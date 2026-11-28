using static Sandbox.Gpu.Glsl;

// Observe the production controller after its fixed step. Initial poses come from native bootstrap values.
[Order( 100 )]
public sealed class FlightAssistProbe : GpuComponent
{
	[Property] public float ExpectedPitch { get; set; }
	[Property] public float ExpectedUp { get; set; } = 1f;
	[Property] public float InitialAltitude { get; set; }
	[State] public int Samples;
	[State] public int Invalid;
	[State] public int BodyChanges;
	[State] public int LastBody;
	[State] public float MaximumPitchError;
	[State] public float MaximumUpError;
	[State] public float MaximumAltitudeError;
	[State] public float MaximumAxesError;
	[State] public float MinimumClearance = 1e9f;
	[State] public float MaximumAltitude;
	[State] public Vector3 Sample90;
	[State] public Vector3 Sample181;
	[State] public Vector3 Sample241;
	[State] public float Boost90;
	[State] public float Boost181;
	[State] public float Boost241;
	[State] public Vector3 FinalNormalizedVelocity;
	[State] public Vector3 FinalForward;
	[State] public Vector3 FinalUp;

	protected override void OnFixedUpdate()
	{
		var ship = Scene.First<IslandShip>();
		var body = PlanetSpace.FindBody( ship.BodyId );
		if ( !ship.Ready || !body.IsValid() ) { Invalid++; return; }
		var radial = body.UpAt( ship.FlightPosition );
		float altitude = body.AltitudeAt( ship.FlightPosition );
		float axes = MathF.Max( abs( ship.FlightForward.Length - 1f ), abs( ship.FlightUp.Length - 1f ) );
		axes = MathF.Max( axes, abs( dot( ship.FlightForward, ship.FlightUp ) ) );
		MaximumAxesError = MathF.Max( MaximumAxesError, axes );
		MaximumPitchError = MathF.Max( MaximumPitchError, abs( dot( ship.FlightForward, radial ) - ExpectedPitch ) );
		MaximumUpError = MathF.Max( MaximumUpError, abs( dot( ship.FlightUp, radial ) - ExpectedUp ) );
		MaximumAltitudeError = MathF.Max( MaximumAltitudeError, abs( altitude - InitialAltitude ) );
		MinimumClearance = MathF.Min( MinimumClearance, altitude );
		MaximumAltitude = MathF.Max( MaximumAltitude, altitude );
		if ( Samples > 0 && LastBody != ship.BodyId ) BodyChanges++;
		LastBody = ship.BodyId;
		Samples++;
		if ( ship.FlightPosition.x != ship.FlightPosition.x || ship.Velocity.x != ship.Velocity.x || axes > 0.01f ) Invalid++;
		if ( Time.Tick == 90 ) { Sample90 = ship.Velocity; Boost90 = ship.FastBoost; }
		if ( Time.Tick == 181 ) { Sample181 = ship.Velocity; Boost181 = ship.FastBoost; }
		if ( Time.Tick == 241 ) { Sample241 = ship.Velocity; Boost241 = ship.FastBoost; }
		FinalNormalizedVelocity = ship.Velocity / MathF.Max( ship.FastBoost, 1f );
		FinalForward = ship.FlightForward;
		FinalUp = ship.FlightUp;
	}
}
