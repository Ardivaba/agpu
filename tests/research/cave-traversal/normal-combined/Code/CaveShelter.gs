using static Sandbox.Gpu.Glsl;

/// <summary>Immutable parameters for a ray's single-cave distance queries. Count 2 selects the general union.</summary>
public struct CaveTrace
{
	public Vector3 Origin;
	public Vector2 Forward;
	public Vector4 Dimensions; // width, height, depth, front
	public Vector2 Extent;     // approach start, conservative distance scale
	public int Count;
	public bool HasProfile;
	public CaveShelter ProfileOwner;
}

/// <summary>Reusable organic excavation, walking clearance and ambient shelter in island metres.</summary>
[Title( "Cave Shelter" ), Category( "Island" ), Order( -5 )]
public sealed class CaveShelter : GpuComponent
{
	/// <summary>WorldPosition is the floor datum. Direction points from the entrance into the cave.</summary>
	[Property] public Vector2 Direction { get; set; } = new Vector2( 0f, -1f );
	[Property] public float Width { get; set; } = 6.9f;
	[Property] public float Depth { get; set; } = 6.9f;
	[Property] public float Front { get; set; } = -3.5f;
	[Property] public float Height { get; set; } = 4.05f;
	[Property] public float InteriorSky { get; set; } = 0.24f;
	[Property] public float ApproachLength { get; set; } = 7f;
	/// <summary>Use the once-baked canonical render profile; disable for an analytic rendering reference.</summary>
	[Property] public bool CacheRenderProfile { get; set; } = true;
	/// <summary>Increment after editing the static canonical profile during a live session.</summary>
	[Property] public int ProfileRevision { get; set; }
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ProfileYZ { get; set; } = "image:cave-profile-yz:512x512";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ProfileFloorBack { get; set; } = "image:cave-profile-floor-back:512x512";
	[Local] public bool ProfileReady;
	[Local] public int ProfileBakeCount;
	[Local] public int ProfileBakes;
	[Local] int LastProfileRevision;
	const int ProfileSize = 512;

	protected override void OnFixedUpdate()
	{
		ProfileBakeCount = 0;
		// All caves share the same canonical shape. Only its first enabled instance owns the shared images,
		// preventing concurrent writes when a scene contains several transformed excavations.
		if ( Scene.First<CaveShelter>() != this || !CacheRenderProfile ) { ProfileReady = false; return; }
		if ( !ProfileReady || LastProfileRevision != ProfileRevision )
		{
			ProfileBakeCount = ProfileSize * ProfileSize;
			ProfileBakes++;
			ProfileReady = false;
			LastProfileRevision = ProfileRevision;
		}
	}

	[Kernel( Threads = ProfileSize * ProfileSize, Local = 128, Count = nameof( ProfileBakeCount ) )]
	void BakeRenderProfile( uint id )
	{
		var cell = new Vector2Int( (int)(id % ProfileSize), (int)(id / ProfileSize) );
		float u = cell.x / (float)(ProfileSize - 1), v = cell.y / (float)(ProfileSize - 1);
		float y = -0.5f + u * 6f, z = -16f + v * 22f;
		ProfileYZ.Store( cell, new Vector4( LeanCentre( y, z ), FlankWidth( y, z ), Shoulder( z ), Crown( z ) - Shoulder( z ) ) );
		float x = -6f + u * 12f;
		ProfileFloorBack.Store( cell, new Vector4( LocalFloor( x, z ), BackZ( x, -0.5f + v * 6f ), 0f, 0f ) );
		// The following kernel/draw sees this only after the engine's dispatch barrier. Earlier tick callbacks
		// still see false and use the analytic profile, including the initial player/controller update.
		if ( id == 0 ) ProfileReady = true;
	}

	// Canonical authored shape, also in tools/cave-shape.mjs for paintings and placed details.
	// Large depth variation gives the chamber its silhouette; smooth small variations break parallel surfaces.
	public static float CentreX( float z ) => 0.35f * MathF.Sin( 0.6f * z + 0.8f ) + 0.18f * MathF.Sin( 1.4f * z - 0.7f );
	public static float HalfWidth( float z ) => 3.65f + 0.55f * MathF.Sin( 0.72f * z + 0.5f ) + 0.22f * MathF.Sin( 1.63f * z - 1f );
	public static float Shoulder( float z ) => 1.95f + 0.3f * MathF.Sin( 0.73f * z + 0.4f );
	public static float Crown( float z ) => 4.2f + 0.5f * MathF.Sin( 0.6f * z - 0.6f ) + 0.18f * MathF.Sin( 1.4f * z + 0.7f );
	public static float LocalFloor( float x, float z ) => (0.045f * MathF.Sin( 0.72f * x + 0.35f * z )
		+ 0.035f * MathF.Sin( 1.27f * z - 0.33f * x ) + 0.02f * MathF.Sin( 1.5f * x - 1.1f * z )) * smoothstep( -10.5f, -7f, z );
	static float FlankWidth( float y, float z ) => HalfWidth( z ) * (0.88f + 0.12f * Math.Clamp( y / Shoulder( z ), 0f, 1f ))
		+ 0.18f * MathF.Sin( 1.4f * z + 0.7f * y ) + 0.1f * MathF.Sin( 2.2f * z - 1.1f * y );
	static float LeanCentre( float y, float z ) => CentreX( z ) + 0.08f * y * MathF.Sin( 0.5f * z );
	public static float WallX( float side, float y, float z )
	{
		float v = MathF.Max( y - Shoulder( z ), 0f ) / (Crown( z ) - Shoulder( z ));
		return LeanCentre( y, z ) + side * FlankWidth( y, z ) * MathF.Sqrt( MathF.Max( 0f, 1f - v * v ) );
	}
	public static float BackZ( float x, float y ) => 3.4f + 0.45f * MathF.Sin( 0.78f * x + 0.5f )
		+ 0.25f * MathF.Sin( 1.25f * y - 0.5f * x ) - 0.13f * x * x - 0.09f * (y - 1.5f) * (y - 1.5f);

	static float ShapeDistance( Vector3 p )
	{
		float width = FlankWidth( p.y, p.z );
		float rise = Crown( p.z ) - Shoulder( p.z );
		var arch = new Vector2( (p.x - LeanCentre( p.y, p.z )) / width, MathF.Max( p.y - Shoulder( p.z ), 0f ) / rise );
		// Conservative factors allow for the spatially varying profile, rather than treating vertical gaps as true distances.
		float sides = (arch.Length - 1f) * MathF.Min( width, rise ) * 0.5f;
		float back = (p.z - BackZ( p.x, p.y )) * 0.45f;
		float floor = (LocalFloor( p.x, p.z ) - p.y) * 0.8f;
		return MathF.Max( MathF.Max( sides, back ), floor );
	}

	static Vector2 ProfileUv( Vector2 normalized ) => (normalized * (ProfileSize - 1) + 0.5f) / ProfileSize;
	static float RenderShapeDistance( Vector3 p )
	{
		var owner = Scene.First<CaveShelter>();
		if ( !owner.IsValid() || !owner.CacheRenderProfile || !owner.ProfileReady ) return ShapeDistance( p );
		return SampleRenderShape( owner.ProfileYZ, owner.ProfileFloorBack, p );
	}
	static float SampleRenderShape( Texture profileYZ, Texture profileFloorBack, Vector3 p )
	{
		if ( p.x < -6f || p.x > 6f || p.y < -0.5f || p.y > 5.5f || p.z < -16f || p.z > 6f ) return ShapeDistance( p );
		var normalized = new Vector3( (p.x + 6f) / 12f, (p.y + 0.5f) / 6f, (p.z + 16f) / 22f );
		var yz = profileYZ.SampleLinear( ProfileUv( new Vector2( normalized.y, normalized.z ) ) );
		float floorHeight = profileFloorBack.SampleLinear( ProfileUv( new Vector2( normalized.x, normalized.z ) ) ).r;
		float backZ = profileFloorBack.SampleLinear( ProfileUv( new Vector2( normalized.x, normalized.y ) ) ).g;
		// Keep the shoulder clamp analytic. Interpolating the already-clamped arch coordinate would round its knee.
		var arch = new Vector2( (p.x - yz.r) / yz.g, MathF.Max( p.y - yz.b, 0f ) / yz.a );
		float sides = (arch.Length - 1f) * MathF.Min( yz.g, yz.a ) * 0.5f;
		return MathF.Max( MathF.Max( sides, (p.z - backZ) * 0.45f ), (floorHeight - p.y) * 0.8f );
	}
	public static float LocalVoidDistance( Vector3 p ) => MathF.Max( ShapeDistance( p ), (-10.5f - p.z) * 0.8f );

	static Vector3 Canonical( CaveShelter cave, Vector3 point )
	{
		var delta = point - Isl.FromSbox( cave.WorldPosition );
		var forward = cave.Direction.Length > 1e-4f ? cave.Direction.Normal : new Vector2( 0f, -1f );
		var xz = new Vector2( delta.x, delta.z );
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / cave.Width,
			delta.y * 4.05f / cave.Height, (dot( xz, forward ) - cave.Front) * 6.9f / cave.Depth - 3.5f );
	}

	/// <summary>Read the current scene once per intersecting ray, rather than at every march/refinement sample.</summary>
	public static CaveTrace PrepareTrace()
	{
		var trace = new CaveTrace();
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			if ( trace.Count != 0 ) { trace.Count = 2; return trace; }
			trace.Count = 1;
			trace.Origin = Isl.FromSbox( cave.WorldPosition );
			trace.Forward = cave.Direction.Length > 1e-4f ? cave.Direction.Normal : new Vector2( 0f, -1f );
			trace.Dimensions = new Vector4( cave.Width, cave.Height, cave.Depth, cave.Front );
			trace.Extent = new Vector2( -3.5f - cave.ApproachLength * 6.9f / cave.Depth,
				MathF.Min( cave.Width / 6.9f, MathF.Min( cave.Height / 4.05f, cave.Depth / 6.9f ) ) );
			trace.HasProfile = cave.CacheRenderProfile && cave.ProfileReady;
			trace.ProfileOwner = cave;
		}
		return trace;
	}

	public static float TraceDistance( CaveTrace trace, Vector3 islandPoint )
	{
		if ( trace.Count != 1 ) return VoidDistance( islandPoint );
		var delta = islandPoint - trace.Origin;
		var xz = new Vector2( delta.x, delta.z );
		var forward = trace.Forward;
		// Preserve Canonical's floating-point operation order. Distributing the ray or premultiplying
		// reciprocal dimensions would change rounding at the excavated surface.
		var p = new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			delta.y * 4.05f / trace.Dimensions.y, (dot( xz, forward ) - trace.Dimensions.w) * 6.9f / trace.Dimensions.z - 3.5f );
		float start = trace.Extent.x, scale = trace.Extent.y;
		// The same conservative bounds as VoidDistance; primary, normal and carved-shadow queries share this prepared path.
		float bounds = MathF.Max( MathF.Abs( p.x ) - 5.7f, MathF.Max( -0.11f - p.y, p.y - 4.9f ) );
		bounds = MathF.Max( bounds, MathF.Max( start - p.z, p.z - 4.12f ) );
		if ( bounds > 0f ) return MathF.Min( 100000f, bounds * scale * 0.2f );
		float entrance = (start - p.z) * 0.8f;
		float shape = trace.HasProfile ? SampleRenderShape( trace.ProfileOwner.ProfileYZ, trace.ProfileOwner.ProfileFloorBack, p ) : ShapeDistance( p );
		return MathF.Min( 100000f, MathF.Max( shape, entrance ) * scale );
	}
	public static Vector3 CanonicalOrigin( CaveTrace trace, Vector3 point )
	{
		var delta = point - trace.Origin;
		var xz = new Vector2( delta.x, delta.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			delta.y * 4.05f / trace.Dimensions.y, (dot( xz, forward ) - trace.Dimensions.w) * 6.9f / trace.Dimensions.z - 3.5f );
	}
	public static Vector3 CanonicalDirection( CaveTrace trace, Vector3 direction )
	{
		var xz = new Vector2( direction.x, direction.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			direction.y * 4.05f / trace.Dimensions.y, dot( xz, forward ) * 6.9f / trace.Dimensions.z );
	}
	public static float CanonicalDistance( CaveTrace trace, Vector3 p )
	{
		float start = trace.Extent.x, scale = trace.Extent.y;
		// The same conservative bounds as VoidDistance; primary, normal and carved-shadow queries share this prepared path.
		float bounds = MathF.Max( MathF.Abs( p.x ) - 5.7f, MathF.Max( -0.11f - p.y, p.y - 4.9f ) );
		bounds = MathF.Max( bounds, MathF.Max( start - p.z, p.z - 4.12f ) );
		if ( bounds > 0f ) return MathF.Min( 100000f, bounds * scale * 0.2f );
		float entrance = (start - p.z) * 0.8f;
		float shape = trace.HasProfile ? SampleRenderShape( trace.ProfileOwner.ProfileYZ, trace.ProfileOwner.ProfileFloorBack, p ) : ShapeDistance( p );
		return MathF.Min( 100000f, MathF.Max( shape, entrance ) * scale );
	}


	/// <summary>Conservative whole-ray broad phase for the excavation volumes, in island metres.</summary>
	public static bool RayMayEnter( Vector3 origin, Vector3 direction, float limit )
	{
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var p = Canonical( cave, origin );
			var forward = cave.Direction.Length > 1e-4f ? cave.Direction.Normal : new Vector2( 0f, -1f );
			var xz = new Vector2( direction.x, direction.z );
			var d = new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / cave.Width,
				direction.y * 4.05f / cave.Height, dot( xz, forward ) * 6.9f / cave.Depth );
			float start = -3.5f - cave.ApproachLength * 6.9f / cave.Depth;
			// Pad the same conservative profile bounds used by VoidDistance. This tests the entire
			// ray once, so ordinary island rays need no cave transforms or component reads per step.
			var low = new Vector3( -5.75f, -0.16f, start - 0.05f );
			var high = new Vector3( 5.75f, 4.95f, 4.17f );
			float near = 0f, far = limit;
			bool outside = false;
			for ( int axis = 0; axis < 3; axis++ )
			{
				float o = axis == 0 ? p.x : axis == 1 ? p.y : p.z;
				float v = axis == 0 ? d.x : axis == 1 ? d.y : d.z;
				float a = axis == 0 ? low.x : axis == 1 ? low.y : low.z;
				float b = axis == 0 ? high.x : axis == 1 ? high.y : high.z;
				if ( MathF.Abs( v ) < 1e-7f ) { if ( o < a || o > b ) outside = true; }
				else
				{
					float t0 = (a - o) / v, t1 = (b - o) / v;
					near = MathF.Max( near, MathF.Min( t0, t1 ) );
					far = MathF.Min( far, MathF.Max( t0, t1 ) );
				}
			}
			if ( !outside && far >= near ) return true;
		}
		return false;
	}

	/// <summary>Negative inside excavated air; all cave components are unioned before subtraction from the terrain.</summary>
	public static float VoidDistance( Vector3 islandPoint )
	{
		float distance = 100000f;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var p = Canonical( cave, islandPoint );
			float start = -3.5f - cave.ApproachLength * 6.9f / cave.Depth;
			float scale = MathF.Min( cave.Width / 6.9f, MathF.Min( cave.Height / 4.05f, cave.Depth / 6.9f ) );
			// These bounds contain the entire authored profile: half width <=4.70, centre/lean <=0.93,
			// floor >=-.10, crown <=4.88, back <=4.10. Outside them, a cheap positive lower bound
			// preserves solid/air classification while avoiding the profile's sine evaluations on every island ray.
			float bounds = MathF.Max( MathF.Abs( p.x ) - 5.7f, MathF.Max( -0.11f - p.y, p.y - 4.9f ) );
			bounds = MathF.Max( bounds, MathF.Max( start - p.z, p.z - 4.12f ) );
			if ( bounds > 0f ) { distance = MathF.Min( distance, bounds * scale * 0.2f ); continue; }
			float entrance = (start - p.z) * 0.8f;
			distance = MathF.Min( distance, MathF.Max( RenderShapeDistance( p ), entrance ) * scale );
		}
		return distance;
	}

	/// <summary>Blend exterior terrain into exposed cave rock only within a narrow band around the excavation.</summary>
	public static float RimWeight( Vector3 point )
	{
		float weight = 0f;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var p = Canonical( cave, point );
			float start = -3.5f - cave.ApproachLength * 6.9f / cave.Depth;
			if ( p.y < 0.3f || p.y > 6.4f || MathF.Abs( p.x ) > 5.7f || p.z > 4.12f || p.z < start ) continue;
			// Material blending needs the exact profile distance, not the deliberately cheap exterior bound.
			float distance = MathF.Max( RenderShapeDistance( p ), (start - p.z) * 0.8f );
			float blend = (1f - smoothstep( 0f, 0.8f, MathF.Max( distance, 0f ) )) * (1f - smoothstep( 5.4f, 6.4f, p.y ));
			weight = MathF.Max( weight, blend );
		}
		return weight;
	}

	/// <summary>The uneven interior floor and the hill roof remain independently walkable at the same XZ.</summary>
	public static float GroundAt( Vector2 xz, float feetHeight, float terrainHeight )
	{
		float ground = terrainHeight;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var origin = Isl.FromSbox( cave.WorldPosition );
			var p = Canonical( cave, new Vector3( xz.x, origin.y, xz.y ) );
			float floor = LocalFloor( p.x, p.z );
			var sample = new Vector3( p.x, floor + 0.4f, p.z );
			if ( p.z < -3.5f - cave.ApproachLength * 6.9f / cave.Depth || ShapeDistance( sample ) > 0f ) continue;
			float roof = origin.y + Crown( p.z ) * cave.Height / 4.05f;
			if ( feetHeight < roof - 0.2f ) ground = MathF.Min( ground, origin.y + floor * cave.Height / 4.05f );
		}
		return ground;
	}

	// Body bounds sample the same curved walls at shin, waist and head height. The walking-height solver
	// handles the uneven floor; these constraints handle the sides, back and overhead surface.
	static void BodyBounds( Vector3 p, float bodyHeight, float radius, out float left, out float right, out float back )
	{
		left = -1000f; right = 1000f; back = 1000f;
		for ( int i = 0; i < 3; i++ )
		{
			float y = p.y + bodyHeight * (i == 0 ? 0.15f : i == 1 ? 0.5f : 1f);
			left = MathF.Max( left, WallX( -1f, y, p.z ) + radius );
			right = MathF.Min( right, WallX( 1f, y, p.z ) - radius );
			back = MathF.Min( back, BackZ( p.x, y ) - radius );
		}
	}
	static float LocalBodyClearance( Vector3 p, float bodyHeight, float radius )
	{
		float left, right, back;
		BodyBounds( p, bodyHeight, radius, out left, out right, out back );
		return MathF.Min( MathF.Min( p.x - left, right - p.x ), MathF.Min( back - p.z, Crown( p.z ) - p.y - bodyHeight ) );
	}
	public static float BodyClearance( Vector3 feet )
	{
		float clearance = -100000f;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var p = Canonical( cave, feet );
			float scale = MathF.Min( cave.Width / 6.9f, MathF.Min( cave.Height / 4.05f, cave.Depth / 6.9f ) );
			clearance = MathF.Max( clearance, LocalBodyClearance( p, 1.8f * 4.05f / cave.Height, 0.22f * 6.9f / cave.Width ) * scale );
		}
		return clearance;
	}

	public static Vector3 ResolveMovement( Vector3 proposedFeet, Vector3 previousFeet )
	{
		var result = proposedFeet;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var origin = Isl.FromSbox( cave.WorldPosition );
			if ( (new Vector2( previousFeet.x - origin.x, previousFeet.z - origin.z )).Length > 24f ) continue;
			var p = Canonical( cave, previousFeet );
			float bodyHeight = 1.8f * 4.05f / cave.Height;
			float radius = 0.22f * 6.9f / cave.Width;
			float entrance = -3.5f - cave.ApproachLength * 6.9f / cave.Depth;
			// No broad clamp of exterior points into the cave. Terrain walking handles the hill outside.
			if ( p.z < entrance || LocalBodyClearance( p, bodyHeight, radius ) < -0.04f ) continue;
			var target = Canonical( cave, result );
			var delta = target - p;
			int steps = Math.Clamp( (int)MathF.Ceiling( delta.Length / 0.18f ), 1, 64 );
			var step = delta / steps;
			for ( int i = 0; i < steps; i++ )
			{
				var next = p + step;
				if ( next.z < entrance ) { p = next; continue; }
				// A jump loses upward travel at the local curved roof, rather than being pushed sideways.
				if ( next.y > p.y && LocalBodyClearance( new Vector3( p.x, next.y, p.z ), bodyHeight, radius ) < 0f )
				{
					float a = p.y, b = next.y;
					for ( int k = 0; k < 8; k++ )
					{
						float m = (a + b) * 0.5f;
						if ( LocalBodyClearance( new Vector3( p.x, m, p.z ), bodyHeight, radius ) >= 0f ) a = m; else b = m;
					}
					next.y = a;
				}
				// Two coupled projections let the player follow a narrowing, wandering wall while sliding.
				for ( int k = 0; k < 2; k++ )
				{
					float left, right, back;
					BodyBounds( next, bodyHeight, radius, out left, out right, out back );
					if ( left <= right ) next.x = Math.Clamp( next.x, left + 0.001f, right - 0.001f );
					else { next.x = p.x; next.y = p.y; }
					BodyBounds( next, bodyHeight, radius, out left, out right, out back );
					next.z = MathF.Min( next.z, back - 0.001f );
				}
				p = next;
			}
			var forward = cave.Direction.Length > 1e-4f ? cave.Direction.Normal : new Vector2( 0f, -1f );
			var rightAxis = new Vector2( -forward.y, forward.x );
			var xz = rightAxis * (p.x * cave.Width / 6.9f) + forward * ((p.z + 3.5f) * cave.Depth / 6.9f + cave.Front);
			result = origin + new Vector3( xz.x, p.y * cave.Height / 4.05f, xz.y );
		}
		return result;
	}

	/// <summary>Sky illumination fades through the mouth and around the same organic volume used by rendering.</summary>
	public static float SkyVisibility( Vector3 islandPoint )
	{
		float visibility = 1f;
		foreach ( var cave in Scene.All<CaveShelter>() )
		{
			var p = Canonical( cave, islandPoint );
			// Outside these exact zero-weight regions, the room blend cannot affect skylight.
			// BackZ never exceeds 4.1 and LocalFloor never falls below -0.1 in canonical space.
			if ( p.z <= -3.75f || p.z >= 5.5f || p.y <= -0.85f ) continue;
			float room = 1f - smoothstep( 0f, 0.6f, RenderShapeDistance( p ) );
			float depth = smoothstep( -3.75f, -1.5f, p.z );
			visibility = MathF.Min( visibility, 1f - room * depth * (1f - Math.Clamp( cave.InteriorSky, 0f, 1f )) );
		}
		return visibility;
	}
	static Vector3 NormalCanonicalPoint( CaveTrace trace, Vector3 point )
	{
		var delta = point - trace.Origin;
		var xz = new Vector2( delta.x, delta.z );
		var forward = trace.Forward;
		return new Vector3( dot( xz, new Vector2( -forward.y, forward.x ) ) * 6.9f / trace.Dimensions.x,
			delta.y * 4.05f / trace.Dimensions.y, (dot( xz, forward ) - trace.Dimensions.w) * 6.9f / trace.Dimensions.z - 3.5f );
	}
	// Zero gradient requests the original finite difference at a CSG/parameter transition.
	public static Vector4 AnalyticNormalQuery( CaveTrace trace, Vector3 point )
	{
		var p = NormalCanonicalPoint( trace, point );
		float scale = trace.Extent.y, pad = .03f / scale;
		if ( MathF.Abs( p.x ) > 5.7f - pad || p.y < -.11f + pad || p.y > 4.9f - pad || p.z < trace.Extent.x + pad || p.z > 4.12f - pad ) return Vector4.Zero;
		float sh = Shoulder( p.z ), rise = Crown( p.z ) - sh;
		float w = FlankWidth( p.y, p.z ), centre = LeanCentre( p.y, p.z );
		float a = (p.x - centre) / w, b = MathF.Max( p.y - sh, 0f ) / rise;
		float r = new Vector2( a, b ).Length, m = MathF.Min( w, rise );
		float sides = (r - 1f) * m * .5f;
		float back = (p.z - BackZ( p.x, p.y )) * .45f;
		float floor = (LocalFloor( p.x, p.z ) - p.y) * .8f;
		float entrance = (trace.Extent.x - p.z) * .8f;
		float highest = MathF.Max( sides, back ), second = MathF.Min( sides, back );
		second = MathF.Max( second, MathF.Min( highest, floor ) ); highest = MathF.Max( highest, floor );
		second = MathF.Max( second, MathF.Min( highest, entrance ) ); highest = MathF.Max( highest, entrance );
		if ( (highest - second) * scale < .06f ) return Vector4.Zero;
		var gradient = new Vector3();
		if ( highest == sides )
		{
			if ( MathF.Abs( w - rise ) * scale < .06f || MathF.Abs( p.y - sh ) * scale < .06f || MathF.Abs( p.y ) * scale < .06f || r < .05f ) return Vector4.Zero;
			float shp = .219f * MathF.Cos( .73f * p.z + .4f );
			float sp = .3f * MathF.Cos( .6f * p.z - .6f ) + .252f * MathF.Cos( 1.4f * p.z + .7f ) - shp;
			float h = HalfWidth( p.z ), hp = .396f * MathF.Cos( .72f * p.z + .5f ) + .3586f * MathF.Cos( 1.63f * p.z - 1f );
			float u = Math.Clamp( p.y / sh, 0f, 1f );
			float wy = .126f * MathF.Cos( 1.4f * p.z + .7f * p.y ) - .11f * MathF.Cos( 2.2f * p.z - 1.1f * p.y );
			float wz = hp * (.88f + .12f * u) + .252f * MathF.Cos( 1.4f * p.z + .7f * p.y ) + .22f * MathF.Cos( 2.2f * p.z - 1.1f * p.y );
			if ( p.y > 0f && p.y < sh ) { wy += h * .12f / sh; wz -= h * .12f * p.y * shp / (sh * sh); }
			float cy = .08f * MathF.Sin( .5f * p.z );
			float cz = .21f * MathF.Cos( .6f * p.z + .8f ) + .252f * MathF.Cos( 1.4f * p.z - .7f ) + .04f * p.y * MathF.Cos( .5f * p.z );
			float A = a / r, B = b / r, my = w < rise ? wy : 0f, mz = w < rise ? wz : sp;
			gradient = new Vector3( m * A / w,
				-m * A * (cy + a * wy) / w + (p.y > sh ? m * B / rise : 0f) + (r - 1f) * my,
				-m * A * (cz + a * wz) / w - (p.y > sh ? m * B * (shp + b * sp) / rise : 0f) + (r - 1f) * mz ) * .5f;
		}
		else if ( highest == back )
		{
			float c = MathF.Cos( 1.25f * p.y - .5f * p.x );
			gradient = new Vector3( -.351f * MathF.Cos( .78f * p.x + .5f ) + .125f * c + .26f * p.x,
				-.3125f * c + .18f * (p.y - 1.5f), 1f ) * .45f;
		}
		else if ( highest == floor )
		{
			if ( MathF.Abs( p.z + 10.5f ) * scale < .06f || MathF.Abs( p.z + 7f ) * scale < .06f ) return Vector4.Zero;
			float A = .72f * p.x + .35f * p.z, B = 1.27f * p.z - .33f * p.x, C = 1.5f * p.x - 1.1f * p.z;
			float baseHeight = .045f * MathF.Sin( A ) + .035f * MathF.Sin( B ) + .02f * MathF.Sin( C );
			float u = Math.Clamp( (p.z + 10.5f) / 3.5f, 0f, 1f );
			float fade = u * u * (3f - 2f * u), derivative = u > 0f && u < 1f ? 6f * u * (1f - u) / 3.5f : 0f;
			gradient = new Vector3( (.0324f * MathF.Cos( A ) - .01155f * MathF.Cos( B ) + .03f * MathF.Cos( C )) * fade, -1f,
				(.01575f * MathF.Cos( A ) + .04445f * MathF.Cos( B ) - .022f * MathF.Cos( C )) * fade + baseHeight * derivative ) * .8f;
		}
		else gradient = new Vector3( 0f, 0f, -.8f );
		var forward = trace.Forward;
		float gx = gradient.x * 6.9f / trace.Dimensions.x, gy = gradient.y * 4.05f / trace.Dimensions.y, gz = gradient.z * 6.9f / trace.Dimensions.z;
		var world = new Vector3( -forward.y * gx + forward.x * gz, gy, forward.x * gx + forward.y * gz );
		return new Vector4( world, highest * scale );
	}

}
