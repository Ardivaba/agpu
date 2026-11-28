using static Sandbox.Gpu.Glsl;

// Fixture-only messages seed a pose once; all subsequent motion uses the production controllers.
public sealed partial class IslandPlayer
{
	[Message] public void FixtureCanonicalPose( int id, Vector3 point, Vector3 heading )
	{
		var body = PlanetSpace.FindBody( id );
		BodyId = id; CanonicalFeet = point; CanonicalReady = true; Placed = true;
		Feet = body.ToChart( point ); Heading = heading.Normal;
		var local = body.DirectionToChart( Feet, Heading );
		Yaw = atan( local.x, local.z ); Pitch = 0f; Vel = Vector3.Zero; CanonicalVelocity = Vector3.Zero;
		OnGround = true; Swim = 0f; LastLandingTick = -1;
	}
}
public sealed partial class IslandShip
{
	[Message] public void FixtureCanonicalPose( int id, Vector3 chart, bool flying )
	{
		var body = PlanetSpace.FindBody( id );
		BodyId = id; BodyObject = body.GameObject; BodyCenter = body.Center; LastRadius = body.SafeRadius();
		FlightPosition = body.ToCanonical( chart );
		FlightForward = body.DirectionToCanonical( chart, new Vector3( 0f, 0f, 1f ) ).Normal;
		FlightUp = body.UpAt( FlightPosition ); Velocity = Vector3.Zero;
		PreviousPosition = FlightPosition; PreviousForward = FlightForward; PreviousUp = FlightUp;
		Ready = true; Piloting = flying; LandingTick = -1;
	}
}

[Order( -35 )]
public sealed class CanonicalStart : GpuComponent
{
	[Property] public int Body { get; set; } = 7007;
	[Property] public int Mode { get; set; }
	[Property] public float BoardAngle { get; set; }
	[State] public bool Started;
	protected override void OnFixedUpdate()
	{
		if ( Started ) return;
		var body = PlanetSpace.FindBody( Body );
		if ( !body.IsValid() ) { Started = true; return; }
		var ship = Scene.First<IslandShip>();
		var player = Scene.First<IslandPlayer>();
		float height = PlanetGeography.HeightOn( body, body.Center + new Vector3( 0f, body.SafeRadius(), 0f ) );
		var chart = Mode == 0 ? new Vector3( 0f, height, body.SafeRadius() * 3.14159265f - 1.5f ) : new Vector3( 0f, height, 0f );
		var feet = body.ToCanonical( chart );
		var heading = body.DirectionToCanonical( chart, new Vector3( 0f, 0f, 1f ) ).Normal;
		var shipChart = chart + new Vector3( 0f, Mode == 2 || Mode == 4 ? 600f : 3.3f, 0f );
		ship.FixtureCanonicalPose( Body, shipChart, Mode >= 2 );
		if ( Mode == 1 )
		{
			chart = new Vector3( cos( BoardAngle ) * 8f, height, sin( BoardAngle ) * 8f );
			feet = body.ToCanonical( chart );
			heading = body.DirectionToCanonical( chart, new Vector3( 0f, 0f, 1f ) ).Normal;
		}
		player.FixtureCanonicalPose( Body, feet, heading );
		Started = true;
	}
}

[Order( 110 )]
public sealed class CanonicalProbe : GpuComponent
{
	[State] public int Ticks;
	[State] public int WalkingTicks;
	[State] public int FlightTicks;
	[State] public int Invalid;
	[State] public int FlatFrames;
	[State] public int CurvedFrames;
	[State] public int Landings;
	[State] public int ActiveBody;
	[State] public int NoBodyFrames;
	[State] public float MaxGroundError;
	[State] public float MaxStep;
	[State] public float PathLength;
	[State] public float MinHeadingAgreement = 1f;
	[State] public float MaxAxisError;
	[State] public float MaxCameraError;
	[State] public Vector3 FirstFeet;
	[State] public Vector3 LastFeet;
	[State] public Vector3 LastHeading;
	[State] public Vector3 FirstShip;
	[State] public Vector3 LastShip;
	[State] public int LastLanding = -1;
	[State] public bool Began;
	[State] public int BodyChanges;
	[State] public int PreviousBody;
	[State] public float MaxFlightResidual;
	[State] public float MaxRawFlightExcess;
	[State] public float MaxFlightRoundingBudget;
	[State] public float MaxCanonicalCameraError;
	[State] public float MinCameraAgreement = 1f;
	[State] public Vector3 PreviousCameraDirection;
	[State] public bool CameraWasFlying;
	protected override void OnFixedUpdate()
	{
		var player = Scene.First<IslandPlayer>();
		var ship = Scene.First<IslandShip>();
		if ( !player.CanonicalReady || !ship.Ready ) return;
		// Message pose initialization takes effect on the following GPU tick. Do not count that
		// deliberate fixture teleport as controller motion; begin once both real controllers receive it.
		if ( !Began )
		{
			int requested = Scene.First<CanonicalStart>().Body;
			if ( player.BodyId != requested || ship.BodyId != requested ) return;
			Began = true;
			PreviousBody = ship.BodyId;
		}
		Ticks++;
		if ( Ticks == 1 ) { FirstFeet = player.CanonicalFeet; FirstShip = ship.FlightPosition; }
		if ( ship.Piloting )
		{
			FlightTicks++;
			if ( Ticks > 1 )
			{
				float travelled = ship.Velocity.Length * Time.Delta;
				float excess = max( (ship.FlightPosition - LastShip).Length - travelled, 0f );
				float steps = clamp( ceil( travelled / 4f ), 1f, 32f );
				// The production collision integrator adds up to32 FP32 substeps in inertial coordinates.
				// Bound their vector rounding using machine epsilon and the actual coordinate magnitude;
				// this does not hide discontinuities from projection or body handoff.
				float rounding = (steps + 3f) * 1.1920929e-7f * (max( ship.FlightPosition.Length, LastShip.Length ) + travelled) + 0.0001f;
				MaxRawFlightExcess = max( MaxRawFlightExcess, excess );
				MaxFlightRoundingBudget = max( MaxFlightRoundingBudget, rounding );
				MaxFlightResidual = max( MaxFlightResidual, max( excess - rounding, 0f ) );
			}
			if ( ship.BodyId != PreviousBody ) BodyChanges++;
		}
		else
		{
			WalkingTicks++;
			var body = PlanetSpace.FindBody( player.BodyId );
			float ground = PlanetGeography.HeightOn( body, player.CanonicalFeet );
			if ( player.OnGround ) MaxGroundError = max( MaxGroundError, abs( body.AltitudeAt( player.CanonicalFeet ) - ground ) );
			if ( Ticks > 1 && Landings == 0 )
			{
				float moved = (player.CanonicalFeet - LastFeet).Length;
				MaxStep = max( MaxStep, moved ); PathLength += moved;
				MinHeadingAgreement = min( MinHeadingAgreement, dot( LastHeading, player.Heading ) );
			}
		}
		if ( ship.LandingTick > LastLanding ) { Landings++; LastLanding = ship.LandingTick; }
		float axes = max( abs( ship.FlightForward.Length - 1f ), abs( ship.FlightUp.Length - 1f ) );
		MaxAxisError = max( MaxAxisError, max( axes, abs( dot( ship.FlightForward, ship.FlightUp ) ) ) );
		if ( player.CanonicalFeet.x != player.CanonicalFeet.x || ship.FlightPosition.x != ship.FlightPosition.x ) Invalid++;
		LastFeet = player.CanonicalFeet; LastHeading = player.Heading; LastShip = ship.FlightPosition;
		PreviousBody = ship.BodyId;
	}
	protected override void OnUpdate()
	{
		var planet = Scene.First<IslandPlanet>();
		ActiveBody = planet.ActiveBodyId;
		if ( !PlanetSpace.ActiveBody().IsValid() ) NoBodyFrames++;
		if ( planet.CurrentRadius == 0f ) FlatFrames++; else CurvedFrames++;
		var forward = Camera.Main.WorldRotation.Forward;
		var up = Camera.Main.WorldRotation.Up;
		MaxCameraError = max( MaxCameraError, max( abs( forward.Length - 1f ), max( abs( up.Length - 1f ), abs( dot( forward, up ) ) ) ) );
		var ship = Scene.First<IslandShip>();
		if ( Began && ship.Piloting )
		{
			var eye = Isl.FromSbox( Camera.Main.WorldPosition );
			var canonicalEye = PlanetSpace.WorldToCanonical( eye );
			var expectedEye = ship.DisplayPosition + (cross( ship.DisplayForward, ship.DisplayUp ).Normal * ship.CameraLocal.x + ship.DisplayUp * ship.CameraLocal.y + ship.DisplayForward * ship.CameraLocal.z) * 10f;
			MaxCanonicalCameraError = max( MaxCanonicalCameraError, (canonicalEye - expectedEye).Length );
			var direction = PlanetSpace.WorldDirectionToCanonical( eye, Isl.DirFromSbox( forward ) ).Normal;
			if ( CameraWasFlying ) MinCameraAgreement = min( MinCameraAgreement, dot( direction, PreviousCameraDirection ) );
			PreviousCameraDirection = direction;
		}
		CameraWasFlying = Began && ship.Piloting;
	}
}
