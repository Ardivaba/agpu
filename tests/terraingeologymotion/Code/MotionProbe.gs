using static Sandbox.Gpu.Glsl;

/// <summary>Intersect a fixed physical radial ray with actual rendered triangles while the observer moves.</summary>
public sealed class MotionProbe : GpuComponent
{
	public const int NearSteps = 33; public const int ProbeLevels = 7;
	[Property] public bool MoveProjection { get; set; }
	[Property] public Vector2 FocusGrid { get; set; } = new Vector2( 52.70413f, 36.74031f );
	[Local] int Work = 24;
	[Local] int Frames;
	[State] public uint DistanceSamples; [State] public uint DistanceMissing; [State] public uint DistanceInvalid; [Buffer(2328)] public Vector4[] FixedSamples; [Buffer(24)] public Vector4[] DistanceRanges; [Buffer(24)] public Vector4[] DistanceErrors;
	[State] public uint Samples;
	[State] public uint Missing;
	[State] public uint Invalid;
	[State] public uint FlatRangeBits;
	[State] public uint BlendRangeBits;
	[State] public uint RigidRangeBits;
	[State] public uint MaximumDirectionErrorBits;
	[State] public uint MaximumFieldErrorBits;
	[State] public uint NearSamples;
	[State] public uint NearMissing;
	[State] public uint NearInvalid;
	[State] public uint SnapSamples;
	[State] public uint SnapMissing;
	[State] public uint SnapMaximumBits;
	[Buffer(ProbeLevels * 3)] public Vector4[] NearRanges;
	[Buffer(ProbeLevels * 3)] public Vector4[] NearDistances;
	[Buffer(ProbeLevels * 9 * NearSteps)] public float[] NearHeights;
	protected override void OnUpdate()
	{
		Work = Frames++ == 2 ? 24 : 0;
		Camera.Set( Isl.ToSbox( new Vector3( 0f, 2f, 0f ) ), Rotation.Identity, 60f, 0.001f, 1e8f );
	}
	static PlanetPatchFrame Layout(){var p=new PlanetPatchFrame();p.Aligned=!Scene.First<PlanetBody>().AuthoredLand;p.WithinRange=true;return p;}
	static PlanetFrame Frame( float radius, float curvature, float angle )
	{
		var frame = new PlanetFrame();
		frame.PhysicalRadius = radius; frame.CurvatureRadius = curvature;
		frame.TangentUp = new Vector3( sin( angle ), cos( angle ), 0f );
		frame.TangentRight = new Vector3( cos( angle ), -sin( angle ), 0f );
		frame.TangentForward = new Vector3( 0f, 0f, 1f );
		return frame;
	}
	static float Intersect( Vector3 eye, Vector3 ray, Vector3 a, Vector3 b, Vector3 c )
	{
		var e1 = b - a; var e2 = c - a;
		var p = cross( ray, e2 ); float determinant = dot( e1, p );
		if ( abs( determinant ) < 1e-9f ) return 1e30f;
		var delta = eye - a; float u = dot( delta, p ) / determinant;
		var q = cross( delta, e1 ); float v = dot( ray, q ) / determinant;
		float distance = dot( e2, q ) / determinant;
		return distance > 0f && u >= -1e-5f && v >= -1e-5f && u + v <= 1.00001f ? distance : 1e30f;
	}
	float CoarseHit( PlanetBody body, PlanetFrame frame, Vector3 direction, Vector3 eye, Vector3 ray )
	{
		var uv = PlanetGlobeTerrain.Coordinates( direction );
		var cell = floor( uv * PlanetGlobeTerrain.Grid );
		var globe = Scene.First<PlanetGlobeTerrain>();
		float nearest = 1e30f;
		// Neighbor cells cover the small angular shift of a straight raster triangle relative to the analytic surface.
		for ( int y = -1; y <= 1; y++ )
		for ( int x = -1; x <= 1; x++ )
		{
			var low = cell + new Vector2( x, y );
			var a = globe.VertexPointIn( body, frame, low / PlanetGlobeTerrain.Grid, true );
			var b = globe.VertexPointIn( body, frame, (low + new Vector2( 0f, 1f )) / PlanetGlobeTerrain.Grid, true );
			var c = globe.VertexPointIn( body, frame, (low + new Vector2( 1f, 0f )) / PlanetGlobeTerrain.Grid, true );
			var d = globe.VertexPointIn( body, frame, (low + new Vector2( 1f, 1f )) / PlanetGlobeTerrain.Grid, true );
			nearest = min( nearest, min( Intersect( eye, ray, a, b, c ), Intersect( eye, ray, b, d, c ) ) );
		}
		return nearest;
	}
	static PlanetFrame ObserverFrame( float radius, float curvature, Vector2 grid )
	{
		var frame = Frame( radius, curvature, 0f );
		frame.TangentUp = PlanetGlobeTerrain.Direction( grid / PlanetGlobeTerrain.Grid );
		frame.TangentRight = cross( frame.TangentUp, new Vector3( 0f, 0f, 1f ) ).Normal;
		frame.TangentForward = cross( frame.TangentRight, frame.TangentUp ).Normal;
		return frame;
	}
	float OwnedSurfaceHit( PlanetBody body, PlanetFrame frame, PlanetPatchFrame patch, Vector2 grid, Vector3 eye, Vector3 ray )
	{
		float nearest = 1e30f;
		var globe = Scene.First<PlanetGlobeTerrain>();
		// These sites stay well inside the atlas; the separate patch fixture covers its seam representatives.
		for ( int level = 0; level < PlanetTerrainPatch.LevelCount( patch ); level++ )
		{
			var centre = PlanetTerrainPatch.LevelCenter( patch, level, 0 );
			int cells = PlanetTerrainPatch.LevelCells( patch, level );
			var cell = floor( (grid - centre) / PlanetTerrainPatch.LevelStep( patch, level ) + cells * 0.5f );
			for ( int y = -1; y <= 1; y++ )
			for ( int x = -1; x <= 1; x++ )
			{
				var candidate = cell + new Vector2( x, y );
				if ( min( candidate.x, candidate.y ) < 0f || max( candidate.x, candidate.y ) >= cells ) continue;
				uint index = PlanetTerrainPatch.CellIndex( patch, 0, level, candidate );
				if ( !PlanetTerrainPatch.TriangleOwned( patch, index ) ) continue;
				for ( uint triangle = 0u; triangle < 2u; triangle++ )
				{
					uint first = index + triangle * 3u;
					var a = PlanetTerrainPatch.VertexPointIn( frame, patch, new PlanetGeographyQuery(), globe, body, first );
					var b = PlanetTerrainPatch.VertexPointIn( frame, patch, new PlanetGeographyQuery(), globe, body, first + 1u );
					var c = PlanetTerrainPatch.VertexPointIn( frame, patch, new PlanetGeographyQuery(), globe, body, first + 2u );
					nearest = min( nearest, Intersect( eye, ray, a, b, c ) );
				}
			}
		}
		var coarse = floor( grid );
		for ( int y = -1; y <= 1; y++ )
		for ( int x = -1; x <= 1; x++ )
		{
			var cell = coarse + new Vector2( x, y );
			if ( PlanetTerrainPatch.ContainsGlobeUv( patch, (cell + 0.5f) / PlanetGlobeTerrain.Grid ) ) continue;
			uint index = (uint)(cell.y * PlanetGlobeTerrain.Grid + cell.x) * 6u;
			for ( uint triangle = 0u; triangle < 2u; triangle++ )
			{
				uint first = index + triangle * 3u;
				var a = globe.VertexPointIn( body, frame, PlanetGlobeTerrain.TriangleUv( first ), true );
				var b = globe.VertexPointIn( body, frame, PlanetGlobeTerrain.TriangleUv( first + 1u ), true );
				var c = globe.VertexPointIn( body, frame, PlanetGlobeTerrain.TriangleUv( first + 2u ), true );
				nearest = min( nearest, Intersect( eye, ray, a, b, c ) );
			}
		}
		return nearest;
	}
	[Kernel( Threads = 24, Local = 32, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void CheckNear( uint id )
	{
		if ( id >= (uint)PlanetTerrainPatch.LevelCount( Layout() ) * 3u ) return;
		var body = Scene.First<PlanetBody>(); float radius = body.SafeRadius();
		int level = (int)(id % (uint)PlanetTerrainPatch.LevelCount( Layout() )), mode = (int)(id / (uint)PlanetTerrainPatch.LevelCount( Layout() ));
		float curvature = mode == 0 ? 0f : mode == 1 ? radius * 8f : radius;
		float spacing = PlanetTerrainPatch.LevelStep( Layout(), level );
		var grid = FocusGrid;
		var direction = PlanetGlobeTerrain.Direction( grid / PlanetGlobeTerrain.Grid );
		float half = PlanetTerrainPatch.LevelCells( Layout(), level ) * 0.5f;
		var middle = grid + new Vector2( half - 2f, 3.3f ) * spacing;
		var fixedFrame = ObserverFrame( radius, curvature, middle );
		var fixedPatch = Layout(); fixedPatch.Uv = middle; fixedPatch.WithinRange = true;
		var ranges = new Vector4(); float maximumDelta = 0f, minDistance = 1e30f, maxDistance = 0f, fieldError = 0f;
		for ( int control = 0; control < 3; control++ )
		{
			float minimum = 1e30f, maximum = -1e30f, previous = 0f;
			for ( int step = 0; step < NearSteps; step++ )
			{
				// Include the full transition plus both sides of its snapped ownership boundary.
				var observer = grid + new Vector2( half - 6f + step * 0.25f, 3.3f ) * spacing;
				var frame = control == 0 ? fixedFrame : ObserverFrame( radius, curvature, observer );
				var patch = fixedPatch; if ( control != 1 ) patch.Uv = observer;
				var eye = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius + body.Height + 5f) );
				var below = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius - body.Height - 5f) );
				var ray = (below - eye).Normal;
				float hit = OwnedSurfaceHit( body, frame, patch, grid, eye, ray );
				if ( hit > 1e20f ) { Atomic.Add( ref NearMissing, 1u ); continue; }
				float height = PlanetSpace.WorldToBodyRelativeIn( frame, eye + ray * hit ).Length - radius;
				NearHeights[id * (3u * NearSteps) + (uint)(control * NearSteps + step)] = height;
				minimum = min( minimum, height ); maximum = max( maximum, height );
				if ( control == 2 )
				{
					if ( step > 0 ) maximumDelta = max( maximumDelta, abs( height - previous ) );
					float distance = atan( cross( direction, frame.TangentUp ).Length, dot( direction, frame.TangentUp ) ) * radius;
					minDistance = min( minDistance, distance ); maxDistance = max( maxDistance, distance );
					fieldError = max( fieldError, abs( height - PlanetGeography.SampleCachedDirection( body, direction ).x ) );
				}
				previous = height;
				if ( height != height ) Atomic.Add( ref NearInvalid, 1u );
				Atomic.Add( ref NearSamples, 1u );
			}
			if ( control == 0 ) ranges.x = maximum - minimum;
			else if ( control == 1 ) ranges.y = maximum - minimum;
			else ranges.z = maximum - minimum;
		}
		ranges.w = maximumDelta; NearRanges[id] = ranges; NearDistances[id] = new Vector4( minDistance, maxDistance, fieldError, spacing );
	}
	[Kernel( Threads = 24, Local = 32, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void CheckSnaps( uint id )
	{
		if ( id >= (uint)PlanetTerrainPatch.LevelCount( Layout() ) * 3u ) return;
		var body = Scene.First<PlanetBody>(); float radius = body.SafeRadius();
		int level = (int)(id % (uint)PlanetTerrainPatch.LevelCount( Layout() )), mode = (int)(id / (uint)PlanetTerrainPatch.LevelCount( Layout() ));
		float curvature = mode == 0 ? 0f : mode == 1 ? radius * 8f : radius;
		float spacing = PlanetTerrainPatch.LevelStep( Layout(), level ), half = PlanetTerrainPatch.LevelCells( Layout(), level ) * 0.5f;
		var grid = FocusGrid;
		var direction = PlanetGlobeTerrain.Direction( grid / PlanetGlobeTerrain.Grid );
		var frame = ObserverFrame( radius, curvature, grid + new Vector2( half - 2f, 3.3f ) * spacing );
		var eye = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius + body.Height + 5f) );
		var below = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius - body.Height - 5f) );
		var ray = (below - eye).Normal;
		float first = ceil( (grid.x + (half - 6f) * spacing) / (2f * spacing) ) * (2f * spacing);
		// Cross actual snapped ownership boundaries at a much smaller distance than the full motion sweep.
		// The minimum spans several atlas-coordinate float ULPs even at the finest level.
		float epsilon = max( spacing * 0.001f, 0.00003f );
		for ( int snap = 0; snap < 4; snap++ )
		{
			var left = Layout(); left.WithinRange = true;
			left.Uv = new Vector2( first + snap * 2f * spacing - epsilon, grid.y + 3.3f * spacing );
			var right = left; right.Uv.x += 2f * epsilon;
			float a = OwnedSurfaceHit( body, frame, left, grid, eye, ray );
			float b = OwnedSurfaceHit( body, frame, right, grid, eye, ray );
			if ( a > 1e20f || b > 1e20f ) { Atomic.Add( ref SnapMissing, 1u ); continue; }
			float ah = PlanetSpace.WorldToBodyRelativeIn( frame, eye + ray * a ).Length - radius;
			float bh = PlanetSpace.WorldToBodyRelativeIn( frame, eye + ray * b ).Length - radius;
			Atomic.Max( ref SnapMaximumBits, floatBitsToUint( abs( bh - ah ) ) );
			Atomic.Add( ref SnapSamples, 1u );
		}
	}
	[Kernel( Threads = 24, Local = 32, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = Scene.First<PlanetBody>();
		float radius = body.SafeRadius();
		int mode = (int)(id / 8u), site = (int)(id % 8u);
		float curvature = mode == 0 ? 0f : mode == 1 ? radius * 8f : radius;
		var direction = normalize( new Vector3( 0.45f + site * 0.004f, 1f, (site - 3.5f) * 0.025f ) );
		float minimum = 1e30f, maximum = -1e30f;
		for ( int step = 0; step <= 16; step++ )
		{
			var frame = Frame( radius, curvature, (step - 8f) * 0.003f );
			var eye = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius + body.Height + 5f) );
			var below = PlanetSpace.BodyRelativeToWorldIn( frame, direction * (radius - body.Height - 5f) );
			var ray = (below - eye).Normal;
			float hit = CoarseHit( body, frame, direction, eye, ray );
			if ( hit > 1e20f ) { Atomic.Add( ref Missing, 1u ); continue; }
			var relative = PlanetSpace.WorldToBodyRelativeIn( frame, eye + ray * hit );
			float height = relative.Length - radius;
			minimum = min( minimum, height ); maximum = max( maximum, height );
			Atomic.Max( ref MaximumDirectionErrorBits, floatBitsToUint( (relative.Normal - direction).Length * radius ) );
			Atomic.Max( ref MaximumFieldErrorBits, floatBitsToUint( abs( height - PlanetGeography.SampleCachedDirection( body, direction ).x ) ) );
			if ( height != height ) Atomic.Add( ref Invalid, 1u );
			Atomic.Add( ref Samples, 1u );
		}
		float range = max( maximum - minimum, 0f );
		if ( mode == 0 ) Atomic.Max( ref FlatRangeBits, floatBitsToUint( range ) );
		else if ( mode == 1 ) Atomic.Max( ref BlendRangeBits, floatBitsToUint( range ) );
		else Atomic.Max( ref RigidRangeBits, floatBitsToUint( range ) );
	}
 [Kernel(Threads=24,Local=32,Stage=KernelStage.Frame,Count=nameof(Work))] void CheckDistances(uint id){
  var body=Scene.First<PlanetBody>();float radius=body.SafeRadius();int bin=(int)(id%8u),mode=(int)(id/8u);
  float curvature=mode==0?0f:mode==1?radius*8f:radius;
  var grid=FocusGrid;var direction=PlanetGlobeTerrain.Direction(grid/PlanetGlobeTerrain.Grid);
  var fixedFrame=ObserverFrame(radius,curvature,grid);
  var query=Scene.First<PlanetGeography>().PrepareQuery();float physical=PlanetGeography.SurfaceHeightIn(query,direction);
  // Live home collision keeps the analytic authored height, not the interpolated render tile.
  if(body.AuthoredLand){var chart=PlanetSpace.ToLocalAt(direction*radius-new Vector3(0f,radius,0f),radius);physical=Isl.Height(new Vector2(chart.x,chart.z));}
  float lo=1e30f,hi=-1e30f,maxStep=0f,previous=0f,minDistance=1e30f,maxDistance=0f,maxError=0f;
  for(int i=0;i<=96;i++){
   var observer=grid+new Vector2(.015f+(bin*96+i)*.03125f,.05f)*(PlanetGlobeTerrain.Grid/124f);
   var patch=Layout();patch.Uv=observer;
   var sampleFrame=MoveProjection?ObserverFrame(radius,curvature,observer):fixedFrame;
   var eye=PlanetSpace.BodyRelativeToWorldIn(sampleFrame,direction*(radius+body.Height+5f));
   var below=PlanetSpace.BodyRelativeToWorldIn(sampleFrame,direction*(radius-body.Height-5f));var ray=(below-eye).Normal;
   float hit=OwnedSurfaceHit(body,sampleFrame,patch,grid,eye,ray);
   if(hit>1e20f){Atomic.Add(ref DistanceMissing,1u);continue;}
   float height=PlanetSpace.WorldToBodyRelativeIn(sampleFrame,eye+ray*hit).Length-radius;
   if(height!=height){Atomic.Add(ref DistanceInvalid,1u);continue;}
   lo=min(lo,height);hi=max(hi,height);if(i>0)maxStep=max(maxStep,abs(height-previous));previous=height;
   var toward=PlanetGlobeTerrain.Direction(observer/PlanetGlobeTerrain.Grid);float distance=atan(cross(direction,toward).Length,dot(direction,toward))*radius;
   FixedSamples[id*97u+(uint)i]=new Vector4(distance,height,physical,0f);minDistance=min(minDistance,distance);maxDistance=max(maxDistance,distance);maxError=max(maxError,abs(height-physical));Atomic.Add(ref DistanceSamples,1u);
  }
  DistanceRanges[id]=new Vector4(minDistance,maxDistance,hi-lo,maxStep);DistanceErrors[id]=new Vector4(maxError,physical,lo,hi);
 }

}