using static Sandbox.Gpu.Glsl;

[Order( -100 )]
public sealed class BodiesSetup : GpuComponent
{
	[Property] public bool Cycle { get; set; }
	[Property] public int ForcedBody { get; set; }
	[State] public int Ticks;
	protected override void OnFixedUpdate()
	{
		Ticks++;
	}
}
[Order( 1000 )]
public sealed class BodiesCamera : GpuComponent
{
	[State, Size( 8 )] public Vector4[] Screens;
	protected override void OnUpdate()
	{
		var setup = Scene.First<BodiesSetup>();
		var player = Scene.First<IslandPlayer>();
		var origin = player.CanonicalFeet;
		var target = setup.Cycle ? origin + new Vector3( 0f, 0f, 100f ) : new Vector3( 0f, 900f, 0f );
		Camera.Main.WorldPosition = Isl.ToSbox( PlanetSpace.CanonicalToWorld( origin ) );
		Camera.Main.WorldRotation = PlanetSpace.CameraRotation( PlanetSpace.CanonicalDirectionToWorld( origin, (target - origin).Normal ),
			PlanetSpace.CanonicalDirectionToWorld( origin, new Vector3( 0f, 1f, 0f ) ) );
		Camera.Main.FieldOfView = 58f;
		if ( setup.Cycle ) return;
		int index = 0;
		var camera = Camera.Main.WorldRotation;
		var forward = Isl.DirFromSbox( camera.Forward );
		var right = -Isl.DirFromSbox( camera.Left );
		var up = Isl.DirFromSbox( camera.Up );
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( body.AuthoredLand || body.BodyId == 1000001 ) continue;
			var delta = PlanetSpace.CanonicalToWorld( body.Center ) - Isl.FromSbox( Camera.Main.WorldPosition );
			float z = dot( delta, forward ), zoom = 1f / tan( radians( 58f ) * 0.5f );
			var screen = new Vector2( dot( delta, right ), dot( delta, up ) ) / z * zoom;
			screen.x /= iResolution.x / iResolution.y;
			screen = screen * 0.5f + 0.5f;
			Screens[index++] = new Vector4( screen.x, screen.y, body.SafeRadius() / z * zoom * 0.5f, body.BodyId );
		}
	}
}
[Order( 90 )]
public sealed class BodiesProbe : GpuComponent
{
	[State] public uint Samples;
	[State] public uint Invalid;
	[State] public uint Difference;
	[State] public uint ErrorBits;
	[State] public uint PoleBits;
	[State] public int BodyMask;
	[State] public int ObservedBakes;
	[State] public int LastBody;
	[State] public float FirstRemote;
	[State] public float ReturnedRemote;
	[State] public float ViewOrbitalBlend;
	[State] public uint PreparedErrorBits;
	[State] public uint PreparedSamples;
	[State] public uint PreparedModes;
	[Local] public int Work;
	void CheckPrepared( PlanetBody body, Vector3 canonical )
	{
		var geography = Scene.First<PlanetGeography>();
		var query = geography.PrepareQuery();
		var chart = body.ToChart( canonical );
		float prepared = PlanetGeography.HeightAtIn( query, new Vector2( chart.x, chart.z ) );
		// The independent canonical/body path retains its own cache identity and sampling logic.
		float reference = PlanetGeography.HeightOn( body, canonical );
		Atomic.Max( ref PreparedErrorBits, floatBitsToUint( abs( prepared - reference ) ) );
		Atomic.Add( ref PreparedSamples, 1u );
		Atomic.Or( ref PreparedModes, query.Cached ? 1u : 2u );
	}
	protected override void OnFixedUpdate()
	{
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() ) CheckPrepared( body, body.Center + new Vector3( 0.7f, 0.2f, 0.4f ).Normal * body.SafeRadius() );
	}
	protected override void OnUpdate()
	{
		Work = 128;
	}
	[Kernel( Threads = 128, Local = 64, Stage = KernelStage.Frame, Count = nameof( Work ) )]
	void Check( uint id )
	{
		var body = PlanetSpace.ActiveBody();
		var twin = PlanetSpace.FindBody( 1000001 );
		float y = ((float)id + 0.5f) / 128f * 2f - 1f;
		float angle = id * 2.39996323f;
		var direction = new Vector3( cos( angle ) * sqrt( 1f - y * y ), y, sin( angle ) * sqrt( 1f - y * y ) );
		float a = PlanetGeography.HeightOn( body, body.Center + direction * body.SafeRadius() );
		float b = PlanetGeography.HeightOn( twin, twin.Center + direction * twin.SafeRadius() );
		CheckPrepared( body, body.Center + direction * body.SafeRadius() );
		Atomic.Add( ref Samples, 1u );
		if ( isnan( a ) || isinf( a ) || a < -40.1f || a > 120.1f ) Atomic.Add( ref Invalid, 1u );
		Atomic.Max( ref ErrorBits, floatBitsToUint( abs( a - b ) ) );
		float other = PlanetGeography.FieldSeed( direction, PlanetGeography.DefaultSeaThreshold, body.Seed + 17 ).x;
		if ( abs( a - other ) > 0.5f ) Atomic.Add( ref Difference, 1u );
		if ( id == 0u )
		{
			ViewOrbitalBlend = PlanetSky.OrbitalBlend();
			var geography = Scene.First<PlanetGeography>();
			ObservedBakes = geography.Bakes; LastBody = body.BodyId;
			BodyMask |= body.BodyId == 101 ? 1 : body.BodyId == 7007 ? 2 : body.BodyId == 92341 ? 4 : 8;
			var pole = body.Center + new Vector3( 0f, -body.SafeRadius(), 0f );
			float h = PlanetGeography.HeightOn( body, pole );
			Atomic.Max( ref PoleBits, floatBitsToUint( abs( h - PlanetGeography.HeightOn( body, pole + new Vector3( 0.001f, 0f, 0f ) ) ) ) );
			var setup = Scene.First<BodiesSetup>();
			if ( body.BodyId == 7007 )
			{
				float sample = PlanetGeography.HeightOn( body, body.Center + new Vector3( 0.7f, 0.2f, 0.4f ).Normal * body.SafeRadius() );
				if ( setup.Ticks < 9 ) FirstRemote = sample; else ReturnedRemote = sample;
			}
		}
	}
}
