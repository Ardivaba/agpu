using static Sandbox.Gpu.Glsl;

public sealed class OceanSetup : GpuComponent
{
	[Property] public bool Pole { get; set; }
	[Property] public float Wind { get; set; } = 7f;
}
[Order( -5 )]
public sealed class OceanCamera : GpuComponent
{
	protected override void OnUpdate()
	{
		var player = Scene.First<IslandPlayer>();
		Camera.Main.WorldPosition = Isl.ToSbox( PlanetSpace.CanonicalToWorld( player.CanonicalFeet ) );
		Camera.Main.WorldRotation = Rotation.Identity;
	}
}
public sealed partial class Ocean
{
	[State] public uint ProbeSamples;
	[State] public uint ProbeInvalid;
	[State] public uint InverseErrorBits;
	[State] public uint FastErrorBits;
	[State] public uint PoleJumpBits;
	[State] public uint HomeHeightBits;
	[State] public uint HomeMeshBits;
	[State] public uint HomeSamples;
	[State] public float ProbeRadius;
	[State] public uint ProjectionPositionBits;
	[State] public uint ProjectionNormalBits;

	Vector4 LegacyWaves( Vector2 p )
	{
		var direction = PlanetGeography.Direction( p );
		var domain = new Vector2( direction.x, direction.z ) * PlanetSpace.BaseRadius();
		return WaveSample( mix( domain, p, HomeWaveWeight( p ) ) );
	}
	float LegacyHeight( Env e, Terrain terrain, Vector2 p )
	{
		var q = p;
		float scale = WaveScale( terrain, p );
		var w = Vector4.Zero;
		for ( int i = 0; i < 2; i++ ) { w = LegacyWaves( q ); q = p - new Vector2( w.x, w.z ) * scale; }
		w = LegacyWaves( q );
		return w.y * scale + (1f - scale) * (Sand.Runup( e, p ) - 0.1f);
	}
	Vector3 LegacyMesh( Env e, Terrain terrain, Vector2 p0, Vector3 camera, float radius )
	{
		var delta = p0 - new Vector2( camera.x, camera.z );
		float edge = MathF.Max( MathF.Abs( delta.x ), MathF.Abs( delta.y ) ) / MathF.Min( 650f, PlanetSpace.BaseRadius() * 0.45f );
		float detail = (1f - smoothstep( 0.7f, 0.9f, edge )) * (1f - smoothstep( 180f, 420f, camera.y ));
		var observer = new Vector3( p0.x, 0f, p0.y );
		var chart = PlanetSpace.ToLocal( PlanetSpace.ToWorldAt( observer, radius ) );
		var geographic = new Vector2( chart.x, chart.z );
		float sc = WaveScale( terrain, geographic );
		var w = LegacyWaves( geographic );
		var horizontal = PlanetSpace.DirectionToLocalAt( observer,
			PlanetSpace.DirectionToWorld( chart, new Vector3( w.x, 0f, w.z ) ), radius );
		return new Vector3( p0.x + horizontal.x * sc * detail,
			(w.y * sc + (1f - sc) * (Sand.Runup( e, geographic ) - 0.1f)) * detail, p0.y + horizontal.z * sc * detail );
	}
	[Kernel( Threads = 256, Local = 64, Stage = KernelStage.Frame )]
	void ProbeWaves( uint id )
	{
		var e = Weather.Read();
		var terrain = Scene.First<Terrain>();
		var frame = PrepareFrame();
		float radius = PlanetSpace.Radius();
		var eye = PlanetSpace.ToLocalAt( Isl.FromSbox( Camera.Main.WorldPosition ), radius );
		var p0 = new Vector2( (int)(id % 16u) - 7.5f, (int)(id / 16u) - 7.5f ) * 8f;
		float foam;
		var forward = Displaced( frame, e, terrain, p0, eye, radius, out foam );
		var baseline = BaselineDisplaced( frame, e, terrain, p0, eye, radius, out foam );
		Atomic.Max( ref ProjectionPositionBits, floatBitsToUint( (forward - baseline).Length ) );
		var px = p0 + new Vector2( 0.2f, 0f ); var pz = p0 + new Vector2( 0f, 0.2f );
		var world = PlanetSpace.ToWorldAt( forward, radius ); var oldWorld = PlanetSpace.ToWorldAt( baseline, radius );
		var normal = cross( PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, pz, eye, radius, out foam ), radius ) - world,
			PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, px, eye, radius, out foam ), radius ) - world ).Normal;
		var oldNormal = cross( PlanetSpace.ToWorldAt( BaselineDisplaced( frame, e, terrain, pz, eye, radius, out foam ), radius ) - oldWorld,
			PlanetSpace.ToWorldAt( BaselineDisplaced( frame, e, terrain, px, eye, radius, out foam ), radius ) - oldWorld ).Normal;
		Atomic.Max( ref ProjectionNormalBits, floatBitsToUint( (normal - oldNormal).Length ) );
		var chart = PlanetSpace.ToLocal( PlanetSpace.ToWorldAt( forward, radius ) );
		var p = new Vector2( chart.x, chart.z );
		float height = WaterHeight( p ), fast = SurfaceHeight( p );
		Atomic.Add( ref ProbeSamples, 1u );
		if ( isnan( height ) || isinf( height ) || isnan( forward.x ) || isnan( forward.z ) ) Atomic.Add( ref ProbeInvalid, 1u );
		Atomic.Max( ref InverseErrorBits, floatBitsToUint( abs( height - chart.y ) ) );
		Atomic.Max( ref FastErrorBits, floatBitsToUint( abs( fast - chart.y ) ) );
		if ( HomeWaveWeight( p ) >= 1f )
		{
			Atomic.Add( ref HomeSamples, 1u );
			Atomic.Max( ref HomeHeightBits, floatBitsToUint( abs( height - LegacyHeight( e, terrain, p ) ) ) );
			Atomic.Max( ref HomeMeshBits, floatBitsToUint( (forward - LegacyMesh( e, terrain, p0, eye, radius )).Length ) );
		}
		if ( id == 0u )
		{
			ProbeRadius = radius;
			var a = new Vector2( 0.001f, 0f );
			var b = new Vector2( 0f, 0.001f );
			var da = Displaced( frame, e, terrain, a, eye, radius, out foam ) - new Vector3( a.x, 0f, a.y );
			var db = Displaced( frame, e, terrain, b, eye, radius, out foam ) - new Vector3( b.x, 0f, b.y );
			Atomic.Max( ref PoleJumpBits, floatBitsToUint( (da - db).Length ) );
		}
	}
}
