using static Sandbox.Gpu.Glsl;

/// <summary>Observe the real controller after its tick and camera update; never writes production component state.</summary>
[Order( 100 )]
public sealed class FlightProbe : GpuComponent
{
	[State] public int Ticks;
	[State] public int FlightTicks;
	[State] public int WalkTicks;
	[State] public int FlatTicks;
	[State] public int CurvedTicks;
	[State] public int Landings;
	[State] public int HighLandRejects;
	[State] public int Invalid;
	[State] public float MaximumAltitude;
	[State] public float MinimumClearance = 1e9f;
	[State] public float LowestAfterSpace = 1e9f;
	[State] public float MaximumChartRadius;
	[State] public float PathLength;
	[State] public float MinimumSunCosine = 1f;
	[State] public float MaximumSunCosine = -1f;
	[State] public int SpaceTicks;
	[State] public int SpaceFlatTicks;
	[State] public int SpaceCurvedTicks;
	[State] public float MaxAxisError;
	[State] public float MaxRemapResidual;
	[State] public float MaxFeetError;
	[State] public float MaxGroundError;
	[State] public float MinimumWalkingChartRadius = 1e9f;
	[State] public float MaxCameraAxisError;
	[State] public float MaxVerticalForward;
	[State] public int CameraSamples;
	[State] public Vector3 FirstFeet;
	[State] public Vector3 LastFeet;
	[State] public Vector3 LastPosition;
	[State] public float LastRadius;
	[State] public int LastLanding = -1;
	[State] public bool WasFlying;
	[State] public bool SawPose;

	protected override void OnFixedUpdate()
	{
		var ship = Scene.First<IslandShip>();
		var player = Scene.First<IslandPlayer>();
		if ( !ship.IsValid() || !player.IsValid() || !ship.Ready || !player.Placed ) return;
		Ticks++;
		if ( Ticks == 1 ) FirstFeet = player.Feet;
		LastFeet = player.Feet;
		float radius = PlanetSpace.Radius();
		var body = PlanetSpace.FindBody( ship.BodyId );
		var p = ship.FlightPosition;
		var chart = body.ToChart( p );
		if ( ship.Piloting ) FlightTicks++; else WalkTicks++;
		if ( !ship.Piloting && player.OnGround )
		{
			var feetXZ = new Vector2( player.Feet.x, player.Feet.z );
			MinimumWalkingChartRadius = MathF.Min( MinimumWalkingChartRadius, feetXZ.Length );
			MaxGroundError = MathF.Max( MaxGroundError, MathF.Abs( player.Feet.y - WalkableDeck.GroundAt( feetXZ, player.Feet.y ) ) );
		}
		if ( radius == 0f ) FlatTicks++; else if ( radius < 1400f ) CurvedTicks++;
		MaximumAltitude = MathF.Max( MaximumAltitude, chart.y - PlanetGeography.HeightOn( body, p ) );
		float clearance = chart.y - MathF.Max( PlanetGeography.HeightOn( body, p ), 0f );
		MinimumClearance = MathF.Min( MinimumClearance, clearance );
		MaximumChartRadius = MathF.Max( MaximumChartRadius, new Vector2( chart.x, chart.z ).Length );
		if ( chart.y >= 2000f )
		{
			SpaceTicks++;
			if ( radius == 0f ) SpaceFlatTicks++;
			else if ( radius < 1400f ) SpaceCurvedTicks++;
		}
		if ( SpaceTicks > 0 ) LowestAfterSpace = MathF.Min( LowestAfterSpace, clearance );
		float axes = MathF.Max( abs( ship.FlightForward.Length - 1f ), abs( ship.FlightUp.Length - 1f ) );
		axes = MathF.Max( axes, abs( dot( ship.FlightForward, ship.FlightUp ) ) );
		MaxAxisError = MathF.Max( MaxAxisError, axes );
		var radialUp = body.UpAt( p );
		if ( radius > 0f && radius < 1400f && chart.y >= 2000f )
		{
			float sunCos = dot( radialUp, PlanetSpace.CanonicalSunDirection );
			MinimumSunCosine = MathF.Min( MinimumSunCosine, sunCos );
			MaximumSunCosine = MathF.Max( MaximumSunCosine, sunCos );
		}
		if ( SawPose && ship.Piloting && WasFlying )
		{
			PathLength += (p - LastPosition).Length;
		}
		MaxVerticalForward = MathF.Max( MaxVerticalForward, abs( dot( ship.FlightForward, radialUp ) ) );
		if ( p.x != p.x || p.y != p.y || p.z != p.z || p.Length > 1e7f || axes > 0.05f ) Invalid++;
		if ( ship.Piloting ) MaxFeetError = MathF.Max( MaxFeetError, (player.Feet - chart).Length );
		if ( SawPose && radius != LastRadius && ship.Piloting && WasFlying )
		{
			float residual = MathF.Max( (p - LastPosition).Length - ship.Velocity.Length * Time.Delta - 0.005f, 0f );
			MaxRemapResidual = MathF.Max( MaxRemapResidual, residual );
		}
		if ( sgKeyPressed( 70 ) > 0.5f && chart.y - PlanetGeography.Height( new Vector2( chart.x, chart.z ) ) > 45f && ship.Piloting ) HighLandRejects++;
		if ( ship.LandingTick > LastLanding ) { LastLanding = ship.LandingTick; Landings++; }
		LastPosition = p;
		LastRadius = radius;
		WasFlying = ship.Piloting;
		SawPose = true;
	}

	protected override void OnUpdate()
	{
		var ship = Scene.First<IslandShip>();
		if ( !ship.IsValid() || !ship.Ready ) return;
		var forward = Camera.Main.WorldRotation.Forward;
		var up = Camera.Main.WorldRotation.Up;
		float error = MathF.Max( abs( forward.Length - 1f ), abs( up.Length - 1f ) );
		error = MathF.Max( error, abs( dot( forward, up ) ) );
		MaxCameraAxisError = MathF.Max( MaxCameraAxisError, error );
		if ( forward.x != forward.x || up.x != up.x ) Invalid++;
		CameraSamples++;
	}
}
