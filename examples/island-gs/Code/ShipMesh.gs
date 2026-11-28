using static Sandbox.Gpu.Glsl;

// The existing Ringgate fighter/cockpit BVH, ported from rg_ship.glsl to GSharp. No GLSL gameplay or rendering bridge.
// ships.bin stores 2048-wide RGBA32F texels: threaded BVH nodes and triangle v0/e1/e2 with palette RGB in their w's.
public sealed partial class IslandShip
{
	Vector4 MeshTexel( int index ) => Meshes.Load( index & 2047, index >> 11 );

	int MeshBase( int mesh )
	{
		var directory = MeshTexel( 0 );
		if ( mesh >= directory.x ) return 0;
		return (int)((mesh == 0 ? directory.y : mesh == 1 ? directory.z : directory.w) + 0.5f);
	}

	float MeshHit( int start, Vector3 origin, Vector3 direction, float limit, out int triangle )
	{
		triangle = -1;
		if ( start <= 0 ) return -1f;
		var header = MeshTexel( start );
		float b = dot( origin, direction );
		float h = b * b - (dot( origin, origin ) - header.z * header.z);
		if ( h < 0f ) return -1f;
		h = sqrt( h );
		float enter = MathF.Max( -b - h, 0f );
		if ( -b + h < 0f || enter >= limit ) return -1f;
		var o = origin + direction * enter;
		int nodes = (int)(header.x + 0.5f);
		int triangles = start + (int)(header.y + 0.5f);
		var inverse = 1f / new Vector3( abs( direction.x ) > 1e-8f ? direction.x : 1e-8f, abs( direction.y ) > 1e-8f ? direction.y : 1e-8f, abs( direction.z ) > 1e-8f ? direction.z : 1e-8f );
		float best = MathF.Min( 2f * h + 0.001f, limit - enter );
		int node = 0;
		// The traversal bound is raised to 4096 by the first step: a runtime trip count, so the driver never
		// considers unrolling the node loop (its exit is the node count, as before).
		int nodeTrips = 1;
		for ( int step = 0; step < nodeTrips; step++ )
		{
			nodeTrips = 4096;
			if ( node >= nodes ) break;
			var a = MeshTexel( start + 1 + 2 * node );
			var c = MeshTexel( start + 2 + 2 * node );
			var ta = (a.xyz - o) * inverse;
			var tb = (c.xyz - o) * inverse;
			var near = min( ta, tb );
			var far = max( ta, tb );
			float tn = MathF.Max( MathF.Max( near.x, near.y ), MathF.Max( near.z, 0f ) );
			float tf = MathF.Min( MathF.Min( far.x, far.y ), far.z );
			if ( tf < tn || tn > best ) { node = (int)(a.w + 0.5f); continue; }
			if ( c.w >= 0f )
			{
				int packed = (int)(c.w + 0.5f);
				int first = packed / 16;
				int count = packed - first * 16;
				int leafCount = min( count, 8 );
				for ( int k = 0; k < leafCount; k++ )
				{
					int ti = triangles + 3 * (first + k);
					var v0 = MeshTexel( ti ).xyz;
					var e1 = MeshTexel( ti + 1 ).xyz;
					var e2 = MeshTexel( ti + 2 ).xyz;
					var pv = cross( direction, e2 );
					float det = dot( e1, pv );
					if ( abs( det ) < 1e-10f ) continue;
					var tv = o - v0;
					float u = dot( tv, pv ) / det;
					if ( u < 0f || u > 1f ) continue;
					var q = cross( tv, e1 );
					float v = dot( direction, q ) / det;
					if ( v < 0f || u + v > 1f ) continue;
					float t = dot( e2, q ) / det;
					if ( t > 1e-5f && t < best ) { best = t; triangle = ti; }
				}
			}
			node++;
		}
		return triangle < 0 ? -1f : enter + best;
	}

	Vector3 MeshNormal( int tri, Vector3 ray )
	{
		var n = cross( MeshTexel( tri + 1 ).xyz, MeshTexel( tri + 2 ).xyz ).Normal;
		return dot( n, ray ) > 0f ? -n : n;
	}

	Vector3 ShadeMesh( Env e, PlanetFrame frame, int tri, Vector3 ray, Vector3 sun, Vector3 sunlight, Vector3 ambient, Vector3 world, Vector3 forward, Vector3 up )
	{
		var a = MeshTexel( tri );
		var b = MeshTexel( tri + 1 );
		var c = MeshTexel( tri + 2 );
		var n = cross( b.xyz, c.xyz ).Normal;
		if ( dot( n, ray ) > 0f ) n = -n;
		var albedo = new Vector3( a.w < 0f ? -1f - a.w : a.w, b.w, c.w );
		float diffuse = MathF.Max( dot( n, sun ), 0f );
		float specular = pow( MathF.Max( dot( n, (sun - ray).Normal ), 0f ), 30f );
		var fill = ambient * (0.65f + 0.35f * n.y) + ambient * 0.5f * MathF.Max( dot( n, -ray ), 0f );
		var worldNormal = Frame( n, forward, up ).Normal;
		// Near the ground the radiance probes light the hull: bounce from the sand and sea below, the sky they leave open.
		Vector3 probe;
		// Read a few metres out along the normal: the probes inside the island's ellipsoid proxy of this hull are dark.
		float near = Gi.AmbientOnBody( e, BodyObject.Get<PlanetBody>(), PlanetSpace.WorldToCanonicalIn( frame, world + worldNormal * 3f ),
			PlanetSpace.WorldDirectionToCanonicalIn( frame, world, worldNormal ).Normal, out probe );
		if ( near > 0f ) fill = mix( fill, probe, near );
		var flash = NuclearWarhead.IrradianceOn( RenderBodyId, world, worldNormal );
		return albedo * (diffuse * sunlight + fill + flash / 3.14159265f) + specular * sunlight * 0.12f;
	}

	// Inverse of Ringgate's yaw/pitch/roll joystick frame, about its original baked pivot.
	Vector3 StickInverse( Vector3 p )
	{
		var a = clamp( Turn / new Vector3( 0.52f, 0.8f, 1.25f ), -1f, 1f );
		float z = -0.35f * a.z;
		float x = -0.35f * a.y;
		float y = 0.3f * a.x;
		p = new Vector3( p.x * cos( z ) + p.y * sin( z ), p.y * cos( z ) - p.x * sin( z ), p.z );
		p = new Vector3( p.x, p.y * cos( x ) + p.z * sin( x ), p.z * cos( x ) - p.y * sin( x ) );
		return new Vector3( p.x * cos( y ) - p.z * sin( y ), p.y, p.z * cos( y ) + p.x * sin( y ) );
	}

	Vector3 Exhaust( Vector3 o, Vector3 d, float tMax )
	{
		float thrust = Math.Clamp( Spool.x * 0.4f, 0f, 1f );
		if ( thrust < 0.01f ) return Vector3.Zero;
		var color = Vector3.Zero;
		float len = 0.14f + 0.85f * thrust;
		float radius = 0.04f + 0.055f * thrust;
		for ( int side = 0; side < 2; side++ )
		{
			var centre = new Vector3( side == 0 ? 0.275f : -0.275f, 0.01f, -0.43f );
			var delta = new Vector2( o.x - centre.x, o.y - centre.y );
			var planar = new Vector2( d.x, d.y );
			float qa = dot( planar, planar );
			float qb = dot( delta, planar );
			float qc = dot( delta, delta ) - radius * radius;
			float disc = qb * qb - qa * qc;
			if ( disc < 0f || qa < 1e-8f ) continue;
			disc = sqrt( disc );
			float t0 = (-qb - disc) / qa;
			float t1 = (-qb + disc) / qa;
			float dz = abs( d.z ) > 1e-6f ? d.z : 1e-6f;
			float za = (centre.z - o.z) / dz;
			float zb = (centre.z - len - o.z) / dz;
			t0 = MathF.Max( MathF.Max( t0, MathF.Min( za, zb ) ), 0f );
			t1 = MathF.Min( MathF.Min( t1, MathF.Max( za, zb ) ), tMax );
			if ( t1 <= t0 ) continue;
			float step = (t1 - t0) / 14f;
			for ( int j = 0; j < 14; j++ )
			{
				var p = o + d * (t0 + step * (j + 0.5f)) - centre;
				float along = -p.z;
				float u = along / len;
				if ( u < 0f || u > 1f ) continue;
				float rr = p.x * p.x + p.y * p.y;
				float sigma = 0.012f + 0.045f * u * (0.5f + thrust);
				float body = exp( -rr / (sigma * sigma) ) * pow( 1f - u, 1.6f );
				float diamond = pow( 0.5f + 0.5f * cos( along / (0.06f + 0.05f * thrust) * 6.2831853f ), 8f ) * exp( -rr / (sigma * sigma * 0.15f) ) * (1f - u);
				float flicker = 0.8f + 0.2f * sin( along * 120f - Time.Now * 40f + p.x * 60f );
				var hot = mix( new Vector3( 1f, 0.92f, 0.88f ) * 5f, new Vector3( 1f, 0.32f, 0.22f ) * 1.6f, smoothstep( 0f, 0.35f, u ) );
				hot = mix( hot, new Vector3( 0.6f, 0.08f, 0.1f ) * 0.8f, smoothstep( 0.35f, 1f, u ) );
				color += (hot * body * flicker + new Vector3( 1f, 0.85f, 0.8f ) * diamond * 3f) * step * (0.25f + 2.2f * thrust) * 12f;
			}
		}
		return color;
	}

	void RenderPose( PlanetFrame frame, out Vector3 position, out Vector3 forward, out Vector3 up )
	{
		position = PlanetSpace.CanonicalToWorldIn( frame, DisplayPosition );
		forward = PlanetSpace.CanonicalDirectionToWorldIn( frame, DisplayPosition, DisplayForward ).Normal;
		up = PlanetSpace.CanonicalDirectionToWorldIn( frame, DisplayPosition, DisplayUp ).Normal;
	}

	// ---- screen culling (TraceBounds): what OnRenderPixel can hit, as boxes in model units placed with the render pose.
	// The hull is its BVH's depth-3 nodes (up to 8 boxes hugging the geometry, so a camera standing next to the ship
	// isn't inside its bounds); while piloting also the cockpit's root box, the stick's sphere about its pivot and the
	// exhaust cylinders (radius 0.095 about x = +-0.275, from z = -0.43 back 0.99).
	const int HullParts = 8;

	// Node `path` (3 bits, first child = bit clear) of the hull's BVH at depth 3; a leaf above it only for the path that
	// keeps to its first children below it. Threaded BVH: node i's first child is i + 1, its second the first's skip.
	bool HullNode( int path, out Vector3 lo, out Vector3 hi )
	{
		lo = Vector3.Zero;
		hi = Vector3.Zero;
		int start = MeshBase( 0 );
		if ( start <= 0 ) return false;
		int node = 0;
		for ( int level = 2; level >= 0; level-- )
		{
			bool second = ((path >> level) & 1) != 0;
			if ( MeshTexel( start + 2 + 2 * node ).w >= 0f )   // a leaf: its box once, on the all-first-children path
			{
				if ( (path & ((2 << level) - 1)) != 0 ) return false;
				break;
			}
			node = second ? (int)(MeshTexel( start + 1 + 2 * (node + 1) ).w + 0.5f) : node + 1;
		}
		lo = MeshTexel( start + 1 + 2 * node ).xyz;
		hi = MeshTexel( start + 2 + 2 * node ).xyz;
		return true;
	}

	void PilotBox( out Vector3 lo, out Vector3 hi )
	{
		lo = new Vector3( -0.38f, -0.19f, -1.43f );
		hi = new Vector3( 0.38f, 0.18f, 0.32f );
		int cockpit = MeshBase( 1 );
		if ( cockpit <= 0 ) return;
		lo = min( lo, MeshTexel( cockpit + 1 ).xyz );
		hi = max( hi, MeshTexel( cockpit + 2 ).xyz );
	}

	// part: hull node (part % 8) or, at 8, the pilot's box; placed at the render pose (part < 9) or, while piloting, where
	// the pilot's own view traces from (CameraLocal: the ship sits where the camera puts it)
	protected override bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs )
	{
		mins = Vector3.Zero;
		maxs = Vector3.Zero;
		if ( !Ready || part >= 2 * (HullParts + 1) || (part > HullParts && !Piloting) ) return false;
		int local = part % (HullParts + 1);
		Vector3 lo, hi;
		if ( local < HullParts ) { if ( !HullNode( local, out lo, out hi ) ) return false; }
		else
		{
			if ( !Piloting ) return false;
			PilotBox( out lo, out hi );
		}
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), RenderBodyId );
		Vector3 position, forward, up;
		RenderPose( frame, out position, out forward, out up );
		if ( part > HullParts ) position = Isl.FromSbox( Render.CameraPosition ) - Frame( CameraLocal, forward, up ) * ModelMetres;
		// the oriented box's world box, a margin on every side (the presentation map bends slightly over the hull)
		var centre = position + Frame( (lo + hi) * 0.5f, forward, up ) * ModelMetres;
		var half = (hi - lo) * (0.5f * ModelMetres);
		var reach = abs( cross( forward, up ).Normal ) * half.x + abs( up ) * half.y + abs( forward ) * half.z;
		reach = reach * 1.02f + new Vector3( 0.5f, 0.5f, 0.5f );
		// s&box space flips axes: the box of both converted corners
		var a = Isl.ToSbox( centre - reach );
		var b = Isl.ToSbox( centre + reach );
		mins = min( a, b );
		maxs = max( a, b );
		return true;
	}

	// ---- the cockpit's cached hull hits -----------------------------------------------------------------------------
	// Aboard, the hull's ray hit per pixel depends only on the camera's pose in the hull, which is constant while the ship
	// flies straight: TraceHull caches every pixel's hit when the pose changes, and the pixel draw tests the frame's
	// jittered ray against the cached triangle alone where the cached depth is continuous, tracing the hull in full only
	// at silhouettes (2.35 ms a frame otherwise). The stick, which moves with the input, is always traced.
	const int HullCacheW = 1920, HullCacheH = 1080;
	[Property, Filter( "nearest" ), Wrap( "clamp" )] public Texture HullCache { get; set; } = "image:ship-hull-cache:1920x1080";
	[Local] public int HullCacheCount;
	[Local] bool HullCacheValid;
	[Local] Vector3 HullKeyEye;
	[Local] Vector3 HullKeyLook;
	[Local] Vector3 HullKeyUp;
	[Local] float HullKeyFocal;
	[Local] int HullKeyMesh;
	[Local] float HullKeyWidth;
	[Local] float HullKeyHeight;

	/// <summary>After UpdateCamera: the cache is retraced when the camera's pose in the hull, the focal length, the mesh
	/// (cockpit or hull) or the resolution changed, and stays valid otherwise.</summary>
	void PrepareHullCache( Vector3 eye, Vector3 look, Vector3 up, float focal )
	{
		HullCacheCount = 0;
		int mesh = Blend < 0.5f ? 1 : 0;
		if ( !Ready || !Piloting || iResolution.x > HullCacheW || iResolution.y > HullCacheH ) { HullCacheValid = false; return; }
		bool same = HullCacheValid && (eye - HullKeyEye).Length < 1e-5f && (look - HullKeyLook).Length < 1e-5f && (up - HullKeyUp).Length < 1e-5f
			&& abs( focal - HullKeyFocal ) < 1e-5f && mesh == HullKeyMesh && iResolution.x == HullKeyWidth && iResolution.y == HullKeyHeight;
		if ( same ) return;
		HullKeyEye = eye; HullKeyLook = look; HullKeyUp = up; HullKeyFocal = focal; HullKeyMesh = mesh;
		HullKeyWidth = iResolution.x; HullKeyHeight = iResolution.y;
		HullCacheCount = (int)iResolution.x * (int)iResolution.y;
		HullCacheValid = true;   // TraceHull writes it this frame, before the render
	}

	[Kernel( Threads = HullCacheW * HullCacheH, Local = 64, Stage = KernelStage.Frame, Count = nameof( HullCacheCount ) )]
	void TraceHull( uint id )
	{
		int width = (int)HullKeyWidth;
		var pixel = new Vector2Int( (int)(id % (uint)width), (int)(id / (uint)width) );
		// The pixel centre's camera ray (the draw's rays carry the frame's sub-pixel jitter; the cache holds the centre).
		var camera = Camera.Main.WorldRotation;
		var forwardWorld = Isl.DirFromSbox( camera.Forward );
		var rightWorld = -Isl.DirFromSbox( camera.Left );
		var upWorld = Isl.DirFromSbox( camera.Up );
		float zoom = 1f / tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		float aspect = HullKeyWidth / max( HullKeyHeight, 1f );
		var uv = (new Vector2( pixel.x, pixel.y ) + 0.5f) / new Vector2( HullKeyWidth, HullKeyHeight );
		var screen = (uv * 2f - 1f) * new Vector2( aspect, 1f );
		var rd = normalize( forwardWorld * zoom + rightWorld * screen.x + upWorld * screen.y );
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), RenderBodyId );
		Vector3 position, forward, up;
		RenderPose( frame, out position, out forward, out up );
		var direction = InFrame( rd, forward, up );
		int triangle;
		float hit = MeshHit( MeshBase( HullKeyMesh ), CameraLocal, direction, 1e6f, out triangle );
		HullCache.Store( pixel, new Vector4( hit, triangle, 0f, 1f ) );
	}
	/// <summary>The ray's distance to one triangle of the mesh texels (-1 on a miss).</summary>
	float TriangleHit( int ti, Vector3 origin, Vector3 direction )
	{
		var v0 = MeshTexel( ti ).xyz;
		var e1 = MeshTexel( ti + 1 ).xyz;
		var e2 = MeshTexel( ti + 2 ).xyz;
		var pv = cross( direction, e2 );
		float det = dot( e1, pv );
		if ( abs( det ) < 1e-10f ) return -1f;
		var tv = origin - v0;
		float u = dot( tv, pv ) / det;
		if ( u < 0f || u > 1f ) return -1f;
		var q = cross( tv, e1 );
		float v = dot( direction, q ) / det;
		if ( v < 0f || u + v > 1f ) return -1f;
		float t = dot( e2, q ) / det;
		return t > 1e-5f ? t : -1f;
	}
	/// <summary>The cached hit for this frame's jittered ray: -2 when the cache cannot answer (the full trace decides).</summary>
	float CachedHullHit( Vector3 rd, Vector3 origin, Vector3 direction, float limit, out int triangle )
	{
		triangle = -1;
		var camera = Camera.Main.WorldRotation;
		var forwardWorld = Isl.DirFromSbox( camera.Forward );
		float facing = dot( rd, forwardWorld );
		if ( facing <= 1e-4f ) return -2f;
		float zoom = 1f / tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		float aspect = HullKeyWidth / max( HullKeyHeight, 1f );
		var screen = new Vector2( dot( rd, -Isl.DirFromSbox( camera.Left ) ), dot( rd, Isl.DirFromSbox( camera.Up ) ) ) / facing * zoom;
		var uv = (screen / new Vector2( aspect, 1f ) + 1f) * 0.5f;
		if ( uv.x < 0f || uv.y < 0f || uv.x >= 1f || uv.y >= 1f ) return -2f;
		var size = new Vector2( HullKeyWidth, HullKeyHeight );
		var atlas = new Vector2( HullCacheW, HullCacheH );
		var pixel = floor( uv * size );
		Vector4 c = HullCache.SampleLinear( (pixel + 0.5f) / atlas );
		if ( c.w < 0.5f ) return -2f;
		// The cached depth must be continuous across the eight neighbours, and none may be nearer: a silhouette, a ridge
		// or a relief the jittered ray could land on is traced in full.
		float reach = max( abs( c.x ) * 0.03f, 0.002f ), nearer = max( abs( c.x ) * 0.003f, 0.0002f );
		for ( int k = 0; k < 8; k++ )
		{
			var offset = new Vector2( k < 3 ? -1f : k < 5 ? 0f : 1f, k == 0 || k == 3 || k == 5 ? -1f : k == 1 || k == 6 ? 0f : 1f );
			var neighbour = clamp( pixel + offset, new Vector2( 0f ), size - 1f );
			Vector4 n = HullCache.SampleLinear( (neighbour + 0.5f) / atlas );
			if ( (n.x < 0f) != (c.x < 0f) || abs( n.x - c.x ) > reach || n.x < c.x - nearer ) return -2f;
		}
		if ( c.x < 0f ) return -1f;   // a continuous miss
		int ti = (int)(c.y + 0.5f);
		float t = TriangleHit( ti, origin, direction );
		if ( t < 0f ) return -2f;   // the jittered ray left the cached triangle: trace
		if ( t >= limit ) return -1f;
		triangle = ti;
		return t;
	}

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Ready ) return false;
		var ro = Isl.FromSbox( ray.Position );
		var rd = Isl.DirFromSbox( ray.Forward );
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), RenderBodyId );
		Vector3 position, forward, up;
		RenderPose( frame, out position, out forward, out up );
		var origin = InFrame( ro - position, forward, up ) / ModelMetres;
		var direction = InFrame( rd, forward, up );
		bool own = Piloting && !Render.Unrolled && Render.RayLevel == 0 && (ro - CameraEye).Length < 0.5f;
		if ( own ) origin = CameraLocal;
		bool cockpit = own && Blend < 0.5f;
		float limit = hitT * Isl.Inch / ModelMetres;
		int triangle = -1;
		float hit = -2f;
		if ( own && HullCacheValid && (cockpit ? 1 : 0) == HullKeyMesh ) hit = CachedHullHit( rd, origin, direction, limit, out triangle );
		if ( hit <= -1.5f ) hit = MeshHit( MeshBase( cockpit ? 1 : 0 ), origin, direction, limit, out triangle );
		bool stick = false;
		var stickRay = direction;
		if ( cockpit )
		{
			var pivot = new Vector3( 0f, -0.0195f, 0.152f );
			stickRay = StickInverse( direction );
			int stickTri;
			float sh = MeshHit( MeshBase( 2 ), pivot + StickInverse( origin - pivot ), stickRay, limit, out stickTri );
			if ( sh >= 0f && (hit < 0f || sh < hit) ) { hit = sh; triangle = stickTri; stick = true; }
		}
		bool drew = false;
		if ( hit >= 0f )
		{
			// Most primary rays miss the ship. Resolve geometry before reading weather or preparing its lighting.
			var e = Weather.Read();
			if ( cockpit && !stick && MeshTexel( triangle ).w < 0f )
			{
				var n = MeshNormal( triangle, direction );
				float fresnel = 0.04f + 0.96f * pow( 1f - abs( dot( n, direction ) ), 5f );
				var reflection = Frame( reflect( direction, n ), forward, up );
				var sky = PlanetSky.Background( e, ro, reflection, Render.PixelAngle );
				color = color * new Vector3( 0.86f, 0.92f, 0.96f ) * (1f - fresnel) + sky * fresnel;
				// A small collimated flight reticle on the original glass, kept clear of the dashboard.
				var q = direction.xy / MathF.Max( direction.z, 0.001f );
				float ring = 1f - smoothstep( 0.0015f, 0.0035f, abs( q.Length - 0.025f ) );
				float crosshair = (1f - smoothstep( 0.001f, 0.002f, MathF.Min( abs( q.x ), abs( q.y ) ) )) * (1f - smoothstep( 0.008f, 0.014f, q.Length ));
				color += new Vector3( 0.35f, 1f, 0.62f ) * MathF.Max( ring, crosshair ) * 1.4f;
			}
			else
			{
				var chart = BodyObject.Get<PlanetBody>().ToChart( DisplayPosition );
				var sunWorld = PlanetSpace.CanonicalDirectionToWorldIn( frame, DisplayPosition, PlanetSpace.CanonicalSunDirection );
				var sun = InFrame( sunWorld, forward, up );
				float solar = SolarVisibility;
				var sunlight = Light.SunColor( e ) * (0.7f * solar);
				float atmosphere = 1f - smoothstep( 120f, 650f, chart.y );
				var ambient = mix( new Vector3( 0.006f, 0.009f, 0.016f ),
					mix( new Vector3( 0.14f, 0.18f, 0.24f ), new Vector3( 0.018f, 0.029f, 0.05f ), MathF.Max( e.Night, 1f - solar ) ), atmosphere );
				color = ShadeMesh( e, frame, triangle, stick ? stickRay : direction, stick ? StickInverse( sun ) : sun, sunlight, ambient,
					ro + rd * (hit * ModelMetres), forward, up );
				if ( !cockpit && hit * ModelMetres > 5f ) color = Light.Fog( e, color, hit * ModelMetres, rd );
				hitT = hit * ModelMetres / Isl.Inch;
				limit = hit;
			}
			drew = true;
		}
		if ( Piloting )
		{
			var exhaust = Exhaust( origin, direction, limit );
			if ( dot( exhaust, exhaust ) > 1e-8f ) { color += exhaust; drew = true; }
		}
		return drew;
	}
}
