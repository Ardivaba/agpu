using static Sandbox.Gpu.Glsl;

public sealed class OceanSetup : GpuComponent
{
	[Property] public bool Pole { get; set; }
	[Property] public float Wind { get; set; } = 7f;
	[Property] public float Altitude { get; set; } = 7f;
}
[Order( -5 )]
public sealed class OceanCamera : GpuComponent
{
	protected override void OnUpdate()
	{
		Camera.Main.WorldPosition = Isl.ToSbox( PlanetSpace.CanonicalToWorld( Scene.First<IslandPlayer>().CanonicalFeet ) );
		Camera.Main.WorldRotation = Rotation.Identity;
	}
}
public sealed partial class Ocean
{
	[State, Size( 512 )] public float[] OriginalMetres;
	[State, Size( 512 )] public float[] CandidateMetres;
	[State, Size( 512 )] public float[] OriginalPixels;
	[State, Size( 512 )] public float[] CandidatePixels;
	[State, Size( 512 )] public float[] ChangePixels;
	[State] public uint GeometrySamples;
	[State] public uint GeometryInvalid;
	[State] public float GeometryRadius;
	[State] public float GeometryTime;

	static float GridAxis( float index, float cells, float spread, float reach )
	{
		float u = index / cells * 2f - 1f;
		return sign( u ) * reach * (exp( spread * abs( u ) ) - 1f) / (exp( spread ) - 1f);
	}
	static float GridIndex( float p, float cells, float spread, float reach )
	{
		float u = sign( p ) * log( 1f + abs( p ) / reach * (exp( spread ) - 1f) ) / spread;
		return clamp( floor( (u + 1f) * 0.5f * cells ), 0f, cells - 1f );
	}
	Vector3 LatticePoint( OceanFrame frame, Env e, Terrain terrain, Vector3 camera, float radius, Vector2 relative, float cells, float spread )
	{
		float ix = GridIndex( relative.x, cells, spread, frame.PatchReach );
		float iz = GridIndex( relative.y, cells, spread, frame.PatchReach );
		float x0 = GridAxis( ix, cells, spread, frame.PatchReach ), x1 = GridAxis( ix + 1f, cells, spread, frame.PatchReach );
		float z0 = GridAxis( iz, cells, spread, frame.PatchReach ), z1 = GridAxis( iz + 1f, cells, spread, frame.PatchReach );
		float u = (relative.x - x0) / (x1 - x0), v = (relative.y - z0) / (z1 - z0);
		var cornerA = u + v <= 1f ? new Vector2( x0, z0 ) : new Vector2( x1, z1 );
		var cornerB = new Vector2( x0, z1 );
		var cornerC = new Vector2( x1, z0 );
		float weightA = u + v <= 1f ? 1f - u - v : u + v - 1f;
		float weightB = u + v <= 1f ? v : 1f - u;
		float weightC = u + v <= 1f ? u : 1f - v;
		var offset = new Vector2( camera.x, camera.z );
		float foam;
		var a = PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, cornerA + offset, camera, radius, out foam ), radius );
		var b = PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, cornerB + offset, camera, radius, out foam ), radius );
		var c = PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, cornerC + offset, camera, radius, out foam ), radius );
		return a * weightA + b * weightB + c * weightC;
	}
	// Pinhole camera aimed at the dense reference point, 900 px high and focal=1.6.
	// These errors intentionally include samples that a real scene might occlude.
	static float GeometryPixelError( Vector3 point, Vector3 reference, Vector3 eye )
	{
		var ray = reference - eye;
		float distance = ray.Length;
		var direction = ray / max( distance, 0.001f );
		var delta = point - reference;
		float depth = max( distance + dot( delta, direction ), 0.001f );
		return (delta - direction * dot( delta, direction )).Length / depth * 720f;
	}
	[Kernel( Threads = 512, Local = 64, Stage = KernelStage.Frame )]
	void ProbeGeometry( uint id )
	{
		var frame = PrepareFrame(); var e = Weather.Read(); var terrain = Scene.First<Terrain>();
		float radius = PlanetSpace.Radius();
		var worldEye = Isl.FromSbox( Camera.Main.WorldPosition );
		var eye = PlanetSpace.ToLocalAt( worldEye, radius );
		int band = (int)(id / 64u);
		float start = band == 0 ? 0.05f : band == 1 ? 0.5f : band == 2 ? 2f : band == 3 ? 5f : band == 4 ? 15f : band == 5 ? 50f : band == 6 ? 150f : 300f;
		float end = band == 0 ? 0.5f : band == 1 ? 2f : band == 2 ? 5f : band == 3 ? 15f : band == 4 ? 50f : band == 5 ? 150f : band == 6 ? 300f : 500f;
		float r = mix( start, end, Isl.Hash11( (float)id * 1.618f + 31.7f ) );
		float angle = Isl.Hash11( (float)id * 2.713f + 61.2f ) * 6.2831853f;
		var relative = new Vector2( cos( angle ), sin( angle ) ) * r;
		float foam;
		var reference = PlanetSpace.ToWorldAt( Displaced( frame, e, terrain, relative + new Vector2( eye.x, eye.z ), eye, radius, out foam ), radius );
		var original = LatticePoint( frame, e, terrain, eye, radius, relative, 496f, 9f );
		var candidate = LatticePoint( frame, e, terrain, eye, radius, relative, 384f, 7f );
		float a = (original - reference).Length, b = (candidate - reference).Length;
		OriginalMetres[id] = a; CandidateMetres[id] = b;
		OriginalPixels[id] = GeometryPixelError( original, reference, worldEye );
		CandidatePixels[id] = GeometryPixelError( candidate, reference, worldEye );
		ChangePixels[id] = GeometryPixelError( candidate, original, worldEye );
		Atomic.Add( ref GeometrySamples, 1u );
		if ( isnan( a ) || isinf( a ) || isnan( b ) || isinf( b ) ) Atomic.Add( ref GeometryInvalid, 1u );
		if ( id == 0u ) { GeometryRadius = radius; GeometryTime = Time.Now; }
	}
}
